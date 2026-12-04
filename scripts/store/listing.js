// Store listing as code: load store/listing/, apply the media fallback, check the
// Partner Center limits offline, turn release notes into "What's new", and merge
// everything into a Microsoft Store submission (submission API resource).
//
// Pure functions only (plus file reads): the network part is in store-api.js and
// the command line in store-submit.js. Tested by tests/store-listing.test.js.

import fs from 'node:fs';
import path from 'node:path';

// Partner Center form limits (characters, counted as JavaScript string length).
// Features: 120 per item is what the Partner Center form shows (the API documents 200).
const LIMITS = {
  title: 256,
  description: 10000,
  shortDescription: 1000,
  releaseNotes: 1500,
  features: { items: 20, length: 120 },
  keywords: { items: 7, length: 30, words: 21 },
  caption: 200,
  trailerTitle: 255,
  screenshots: 10,
};

// Image requirements (App screenshots, images, and trailers, Partner Center docs).
const IMAGE_RULES = {
  Screenshot: { label: 'desktop screenshot', check: (w, h) => {
    const [a, b] = w >= h ? [w, h] : [h, w];
    return a >= 1366 && b >= 768 && a <= 3840 && b <= 2160;
  }, expected: 'from 1366x768 to 3840x2160 (landscape or portrait)' },
  StoreLogoSquare: { label: '1:1 box art', sizes: [[1080, 1080], [2160, 2160]] },
  StoreLogo9x16: { label: '2:3 poster art', sizes: [[720, 1080], [1440, 2160]] },
  Icon: { label: '1:1 app tile icon', sizes: [[300, 300]] },
  PromotionalArt16x9: { label: '16:9 super hero art', sizes: [[1920, 1080], [3840, 2160]] },
  TrailerThumbnail: { label: 'trailer thumbnail', sizes: [[1920, 1080]] },
};
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_TRAILER_BYTES = 2 * 1024 * 1024 * 1024;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Store languages of the app: store/listing/store.json ("languages"). The tests keep
// them equal to the MSIX manifest <Resource> list and to the interface languages.
function declaredLanguages(repoRoot, listingRoot = path.join(repoRoot, 'store/listing')) {
  return readJson(path.join(listingRoot, 'store.json')).languages;
}

// Interface locales of the app: the keys of TRANSLATIONS in src/i18n.ts ("en", "fr"...).
function interfaceLanguages(repoRoot) {
  const ts = fs.readFileSync(path.join(repoRoot, 'src/i18n.ts'), 'utf8');
  const block = ts.match(/const TRANSLATIONS[^=]*=\s*\{([^}]*)\}/);
  if (!block) throw new Error('TRANSLATIONS not found in src/i18n.ts');
  return [...block[1].matchAll(/([a-z]{2,3})\s*:/g)].map((m) => m[1]);
}

// <Resource Language="..."/> of the MSIX manifest, lower-cased.
function manifestLanguages(repoRoot) {
  const xml = fs.readFileSync(path.join(repoRoot, 'src-tauri/AppxManifest.xml'), 'utf8');
  return [...xml.matchAll(/<Resource\s+Language="([^"]+)"/g)].map((m) => m[1].toLowerCase());
}

function joinText(value) {
  return Array.isArray(value) ? value.join('\n') : (value ?? '');
}

// Width and height of a PNG, from its IHDR chunk; null when not a PNG.
function pngSize(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    const sig = '89504e470d0a1a0a';
    if (buf.subarray(0, 8).toString('hex') !== sig || buf.subarray(12, 16).toString() !== 'IHDR') return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } finally {
    fs.closeSync(fd);
  }
}

// Width and height of the first video track of an MP4/MOV (tkhd box), or null.
function mp4VideoSize(file) {
  const buf = fs.readFileSync(file);
  for (let at = buf.indexOf('tkhd'); at !== -1; at = buf.indexOf('tkhd', at + 4)) {
    const size = buf.readUInt32BE(at - 4);
    const end = at - 4 + size;
    if (size < 84 || end > buf.length) continue;
    const width = buf.readUInt32BE(end - 8) / 65536;
    const height = buf.readUInt32BE(end - 4) / 65536;
    if (width > 0 && height > 0) return { width, height };
  }
  return null;
}

// The file for a media path in a language, or the fallback language's one.
function resolveMedia(listingRoot, lang, relPath, fallbackLanguage) {
  const own = path.join(listingRoot, lang, 'media', relPath);
  if (fs.existsSync(own)) return { file: own, sourceLanguage: lang, fallback: false };
  const fb = path.join(listingRoot, fallbackLanguage, 'media', relPath);
  if (fs.existsSync(fb)) return { file: fb, sourceLanguage: fallbackLanguage, fallback: true };
  return null;
}

// Path of a media file inside the upload zip: one entry per source file, shared by
// every language that falls back to it.
function zipPathFor(listingRoot, file) {
  return path.relative(listingRoot, file).split(path.sep).join('/');
}

// Load store/listing/ into a neutral model: per language, texts and media files.
function loadListings(repoRoot, { listingRoot = path.join(repoRoot, 'store/listing') } = {}) {
  const config = readJson(path.join(listingRoot, 'store.json'));
  const fallbackLanguage = config.fallbackLanguage;
  const languages = declaredLanguages(repoRoot, listingRoot);
  const listings = {};
  const errors = [];
  for (const lang of languages) {
    const file = path.join(listingRoot, lang, 'listing.json');
    if (!fs.existsSync(file)) {
      errors.push(`${lang}: missing ${path.relative(repoRoot, file)}`);
      continue;
    }
    const text = readJson(file);
    const media = config.media;
    const screenshots = media.screenshots.map((rel, i) => ({
      imageType: 'Screenshot', rel, caption: (text.screenshotCaptions || [])[i] || '',
      resolved: resolveMedia(listingRoot, lang, rel, fallbackLanguage),
    }));
    const images = media.images.map((img) => ({
      imageType: img.imageType, rel: img.file, caption: '',
      resolved: resolveMedia(listingRoot, lang, img.file, fallbackLanguage),
    }));
    let trailer = null;
    if (media.trailer) {
      trailer = {
        title: text.trailerTitle || text.title,
        video: resolveMedia(listingRoot, lang, media.trailer.video, fallbackLanguage),
        thumbnail: resolveMedia(listingRoot, lang, media.trailer.thumbnail, fallbackLanguage),
      };
    }
    listings[lang] = {
      title: text.title,
      shortDescription: joinText(text.shortDescription),
      description: joinText(text.description),
      features: text.features || [],
      keywords: text.keywords || [],
      screenshotCaptions: text.screenshotCaptions || [],
      screenshots,
      images,
      trailer,
    };
  }
  return { config, fallbackLanguage, languages, listings, errors, listingRoot };
}

// Check texts and media against the limits; returns { errors, warnings }.
function validate(model, { checkFiles = true } = {}) {
  const errors = [...model.errors];
  const warnings = [];
  const seenWarn = new Set();
  const len = (s) => [...(s ?? '')].length;
  for (const [lang, l] of Object.entries(model.listings)) {
    const e = (msg) => errors.push(`${lang}: ${msg}`);
    const all = [l.title, l.shortDescription, l.description, ...l.features, ...l.keywords, ...l.screenshotCaptions, l.trailer && l.trailer.title];
    // Soft hyphens (the app's locales use them as line-break hints) show up as stray
    // characters or break search terms in the Store; control characters are rejected.
    if (all.some((t) => /[\u00AD\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(t || ''))) e('contains a soft hyphen (U+00AD) or a control character');
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(lang)) e('listing language codes must be lower case (e.g. en-us)');
    if (!l.title) e('title is empty');
    else if (len(l.title) > LIMITS.title) e(`title is ${len(l.title)} characters (max ${LIMITS.title})`);
    if (!l.description) e('description is empty');
    else if (len(l.description) > LIMITS.description) e(`description is ${len(l.description)} characters (max ${LIMITS.description})`);
    if (len(l.shortDescription) > LIMITS.shortDescription) e(`short description is ${len(l.shortDescription)} characters (max ${LIMITS.shortDescription})`);
    if (l.features.length > LIMITS.features.items) e(`${l.features.length} features (max ${LIMITS.features.items})`);
    l.features.forEach((f, i) => {
      if (!f.trim()) e(`feature ${i + 1} is empty`);
      if (len(f) > LIMITS.features.length) e(`feature ${i + 1} is ${len(f)} characters (max ${LIMITS.features.length}): "${f}"`);
    });
    if (l.keywords.length > LIMITS.keywords.items) e(`${l.keywords.length} keywords (max ${LIMITS.keywords.items})`);
    let words = 0;
    l.keywords.forEach((k, i) => {
      if (len(k) > LIMITS.keywords.length) e(`keyword ${i + 1} is ${len(k)} characters (max ${LIMITS.keywords.length}): "${k}"`);
      words += k.trim().split(/\s+/).filter(Boolean).length;
    });
    if (words > LIMITS.keywords.words) e(`keywords hold ${words} words (max ${LIMITS.keywords.words})`);
    if (l.screenshots.length > LIMITS.screenshots) e(`${l.screenshots.length} screenshots (max ${LIMITS.screenshots})`);
    if (l.screenshotCaptions.length && l.screenshotCaptions.length !== l.screenshots.length) {
      e(`${l.screenshotCaptions.length} screenshot captions for ${l.screenshots.length} screenshots`);
    }
    l.screenshotCaptions.forEach((c, i) => {
      if (len(c) > LIMITS.caption) e(`caption ${i + 1} is ${len(c)} characters (max ${LIMITS.caption})`);
    });
    if (l.trailer && len(l.trailer.title) > LIMITS.trailerTitle) e(`trailer title is ${len(l.trailer.title)} characters (max ${LIMITS.trailerTitle})`);

    if (!checkFiles) continue;
    const media = [...l.screenshots, ...l.images];
    if (l.trailer) media.push({ imageType: 'TrailerThumbnail', rel: l.trailer.thumbnail ? path.relative(model.listingRoot, l.trailer.thumbnail.file) : 'trailer thumbnail', resolved: l.trailer.thumbnail });
    for (const m of media) {
      if (!m.resolved) { e(`missing media ${m.rel} (no own file and no ${model.fallbackLanguage} file)`); continue; }
      const key = m.resolved.file;
      if (seenWarn.has(key)) continue; // each source file checked once
      seenWarn.add(key);
      const where = zipPathFor(model.listingRoot, key);
      const size = pngSize(key);
      if (!size) { errors.push(`${where}: not a PNG`); continue; }
      if (fs.statSync(key).size > MAX_IMAGE_BYTES) errors.push(`${where}: larger than 50 MB`);
      const rule = IMAGE_RULES[m.imageType];
      if (!rule) { warnings.push(`${where}: no size rule for image type ${m.imageType}`); continue; }
      const ok = rule.check ? rule.check(size.width, size.height) : rule.sizes.some(([w, h]) => w === size.width && h === size.height);
      if (!ok) {
        const expected = rule.expected || rule.sizes.map(([w, h]) => `${w}x${h}`).join(' or ');
        errors.push(`${where}: ${size.width}x${size.height} is not a valid ${rule.label} (${expected})`);
      }
    }
    if (l.trailer) {
      if (!l.trailer.video) e('missing trailer video');
      else if (!seenWarn.has(l.trailer.video.file)) {
        seenWarn.add(l.trailer.video.file);
        const where = zipPathFor(model.listingRoot, l.trailer.video.file);
        if (!/\.(mp4|mov)$/i.test(l.trailer.video.file)) errors.push(`${where}: trailer must be .mp4 or .mov`);
        if (fs.statSync(l.trailer.video.file).size > MAX_TRAILER_BYTES) errors.push(`${where}: trailer larger than 2 GB`);
        const v = mp4VideoSize(l.trailer.video.file);
        if (!v) warnings.push(`${where}: could not read the video size`);
        else if (v.width !== 1920 || v.height !== 1080) errors.push(`${where}: trailer is ${v.width}x${v.height}, must be 1920x1080`);
      }
    }
  }
  for (const marker of ['PLACEHOLDER', 'PLACEHOLDER.md']) {
    for (const lang of Object.keys(model.listings)) {
      const f = path.join(model.listingRoot, lang, 'media', marker);
      if (fs.existsSync(f)) warnings.push(`${lang}: media are placeholders (${path.relative(model.listingRoot, f)}): ${fs.readFileSync(f, 'utf8').trim().split('\n')[0]}`);
    }
  }
  return { errors, warnings };
}

// ---------------------------------------------------------------- What's new

const WHATS_NEW_BLOCK = /<!--\s*store-whats-new:([a-z]{2,3}(?:-[a-z0-9]+)*)\s*-->([\s\S]*?)<!--\s*\/store-whats-new\s*-->/gi;

// Markdown release notes (GitHub generated or hand written) to plain Store text.
function markdownToStoreText(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (let line of lines) {
    if (/^\s*\*\*Full Changelog\*\*/i.test(line)) continue;
    if (/^\s*<!--.*-->\s*$/.test(line)) continue;
    if (/^#{1,6}\s+(What's Changed|New Contributors)\s*$/i.test(line)) continue;
    if (/^\s*\*\s+@\S+ made their first contribution/i.test(line)) continue;
    line = line
      .replace(/\s+by @[\w-]+(\[bot\])? in https?:\/\/\S+$/i, '') // "by @user in <PR url>"
      .replace(/\s+\(#\d+\)\s*$/, '') // "(#14)"
      .replace(/\s+in https?:\/\/github\.com\/\S+\/pull\/\d+\s*$/i, '');
    const bullet = line.match(/^\s*[*-]\s+(.*)$/);
    if (bullet) {
      let item = bullet[1].replace(/^(feat|fix|perf|docs|ci|chore|refactor|test|build|style)(\([^)]*\))?!?:\s*/i, '');
      item = item.charAt(0).toUpperCase() + item.slice(1);
      line = `• ${item}`;
    }
    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1');
    out.push(line.trimEnd());
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function truncate(text, max) {
  const chars = [...text];
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join('');
  const at = cut.lastIndexOf('\n');
  return (at > max * 0.6 ? cut.slice(0, at) : cut).trimEnd() + '…';
}

// Per-language "What's new" from the release notes: a block
// <!-- store-whats-new:fr-fr --> ... <!-- /store-whats-new --> gives that language its
// own text; the rest of the notes is the text of every other language.
// Returns { default: string|null, byLanguage: {lang: string} }.
function whatsNewFromReleaseNotes(md, max = LIMITS.releaseNotes) {
  const byLanguage = {};
  const rest = (md || '').replace(WHATS_NEW_BLOCK, (_, lang, body) => {
    const t = markdownToStoreText(body);
    if (t) byLanguage[lang.toLowerCase()] = truncate(t, max);
    return '';
  });
  const text = markdownToStoreText(rest);
  return { default: text ? truncate(text, max) : null, byLanguage };
}

// ---------------------------------------------------------------- Submission merge

const MANAGED_IMAGE_TYPES = new Set(['Screenshot', 'StoreLogoSquare', 'StoreLogo9x16', 'Icon', 'PromotionalArt16x9']);

// Merge the model into a submission resource returned by the API (create or get).
// opts.packageLanguages: languages of the MSIX (their title comes from the manifest);
// opts.trailers: false when the app has no hasAdvancedListingPermission.
// Returns { submission, files: [{ zipPath, file }] } where files is what the zip holds.
// Existing images of the managed types are marked PendingDelete and replaced; other
// images (Xbox, etc.) and every other listing field (privacy URL, support contact...)
// are kept as cloned from the last published submission.
function mergeSubmission(current, model, opts = {}) {
  const {
    packagePath, packageZipName, whatsNew, certificationNotes, friendlyName, updateListing = true,
    packageLanguages = [], trailers: withTrailers = true,
  } = opts;
  const inPackage = new Set(packageLanguages.map((l) => l.toLowerCase()));
  const sub = structuredClone(current);
  const files = new Map(); // zipPath -> file
  const add = (file) => {
    const zp = zipPathFor(model.listingRoot, file);
    files.set(zp, file);
    return zp;
  };

  if (packagePath) {
    const name = packageZipName || path.basename(packagePath);
    sub.applicationPackages = (sub.applicationPackages || []).map((p) => ({ ...p, fileStatus: 'PendingDelete' }));
    sub.applicationPackages.push({ fileName: name, fileStatus: 'PendingUpload', minimumDirectXVersion: 'None', minimumSystemRam: 'None' });
    files.set(name, packagePath);
  }
  if (friendlyName) sub.friendlyName = friendlyName;
  if (certificationNotes) sub.notesForCertification = certificationNotes;

  if (updateListing) {
    sub.listings = sub.listings || {};
    for (const [lang, l] of Object.entries(model.listings)) {
      const listing = sub.listings[lang] || { baseListing: {}, platformOverrides: {} };
      const base = { ...(listing.baseListing || {}) };
      // The title of a language the package declares comes from the manifest
      // (DisplayName); setting it too makes the submission fail after commit
      // (StoreBroker PDP.md). Only languages outside the package take a reserved name.
      if (!inPackage.has(lang)) base.title = l.title;
      base.description = l.description;
      base.shortDescription = l.shortDescription;
      base.features = [...l.features];
      base.keywords = [...l.keywords];
      const notes = whatsNew && (whatsNew.byLanguage[lang] ?? whatsNew.default);
      if (notes) base.releaseNotes = notes;
      const kept = (base.images || [])
        .filter((img) => img.fileStatus !== 'PendingUpload')
        .map((img) => (MANAGED_IMAGE_TYPES.has(img.imageType) ? { ...img, fileStatus: 'PendingDelete' } : img));
      const fresh = [...l.screenshots, ...l.images]
        .filter((m) => m.resolved)
        .map((m) => ({ fileName: add(m.resolved.file), fileStatus: 'PendingUpload', imageType: m.imageType, description: m.caption || '' }));
      base.images = [...kept, ...fresh];
      sub.listings[lang] = { ...listing, baseListing: base };
    }

    // Trailers: one trailer per distinct video; each language gets the trailer of its
    // own video (or the fallback one), with its title and thumbnail.
    const trailers = new Map(); // video file -> trailer resource
    for (const [lang, l] of Object.entries(withTrailers ? model.listings : {})) {
      if (!l.trailer || !l.trailer.video || !l.trailer.thumbnail) continue;
      const videoFile = l.trailer.video.file;
      if (!trailers.has(videoFile)) trailers.set(videoFile, { videoFileName: add(videoFile), trailerAssets: {} });
      trailers.get(videoFile).trailerAssets[lang] = {
        title: l.trailer.title,
        imageList: [{ fileName: add(l.trailer.thumbnail.file), description: l.trailer.title }],
      };
    }
    if (trailers.size) sub.trailers = [...trailers.values()];
  }

  return { submission: sub, files: [...files].map(([zipPath, file]) => ({ zipPath, file })) };
}

// Summary of a submission for logs and the dry run (no long texts).
function summarize(sub) {
  const out = {
    friendlyName: sub.friendlyName,
    notesForCertification: sub.notesForCertification,
    applicationPackages: (sub.applicationPackages || []).map((p) => `${p.fileStatus} ${p.fileName}`),
    listings: {},
    trailers: (sub.trailers || []).map((t) => ({ video: t.videoFileName, languages: Object.keys(t.trailerAssets || {}) })),
  };
  for (const [lang, l] of Object.entries(sub.listings || {})) {
    const b = l.baseListing || {};
    out.listings[lang] = {
      title: b.title,
      description: `${[...(b.description || '')].length} chars`,
      shortDescription: `${[...(b.shortDescription || '')].length} chars`,
      releaseNotes: b.releaseNotes ? `${[...b.releaseNotes].length} chars: ${b.releaseNotes.split('\n')[0].slice(0, 80)}` : '(unchanged)',
      features: (b.features || []).length,
      keywords: b.keywords,
      images: (b.images || []).filter((i) => i.fileStatus === 'PendingUpload').map((i) => `${i.imageType} ${i.fileName}`),
      imagesRemoved: (b.images || []).filter((i) => i.fileStatus === 'PendingDelete').length,
    };
  }
  return out;
}

export {
  LIMITS,
  IMAGE_RULES,
  declaredLanguages,
  interfaceLanguages,
  manifestLanguages,
  pngSize,
  mp4VideoSize,
  resolveMedia,
  loadListings,
  validate,
  markdownToStoreText,
  whatsNewFromReleaseNotes,
  mergeSubmission,
  summarize,
  truncate,
};
