#!/usr/bin/env node
// Submit PDF Rider to the Microsoft Store through the submission API: package,
// per-language listings (texts, screenshots, logos, super hero art, trailers),
// certification notes, commit, then poll until the submission reaches certification.
//
//   node scripts/store/store-submit.js --dry-run [--msix <file>] [--release-notes <file>]
//   node scripts/store/store-submit.js --msix <file> --tag v0.2.38 --release-notes notes.md
//
// Options:
//   --msix <file>            MSIX to upload (optional in --dry-run)
//   --tag <vX.Y.Z>           release tag, used in the submission friendly name
//   --release-notes <file>   release notes (Markdown) -> "What's new" (see store/listing/README.md)
//   --package-only           upload the package only, keep the listings as they are
//   --replace-pending        delete a pending submission that this pipeline did not create
//                            (never one that is already in certification or publishing)
//   --no-commit              stop after uploading (leaves a draft in Partner Center)
//   --poll-minutes <n>       how long to poll after commit (default 30)
//   --out <dir>              dry run: write payload.json, summary.json and upload.zip there
//   --dry-run                build and validate offline; no network
//
// Environment (CI): MICROSOFT_STORE_TENANT_ID, MICROSOFT_STORE_CLIENT_ID,
// MICROSOFT_STORE_CLIENT_SECRET, STORE_APP_ID (9NJD0V2MC740, set by the workflows).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from './listing.js';
import { buildZip } from './zip.js';

const SCRIPT = fileURLToPath(import.meta.url);
const REPO_ROOT = path.join(path.dirname(SCRIPT), '..', '..');

// Submission states (get-status-for-an-app-submission).
const DRAFT_STATES = new Set(['PendingCommit', 'CommitFailed']);
const FAILED_STATES = new Set(['PreProcessingFailed', 'CertificationFailed', 'ReleaseFailed', 'PublishFailed', 'Canceled']);
const IN_FLIGHT_STATES = new Set(['CommitStarted', 'PreProcessing', 'Certification', 'Release', 'Publishing', 'PendingPublication']);
// Last line of the certification notes of every submission this pipeline creates:
// how a later run recognizes its own drafts (friendlyName may not be settable).
const PIPELINE_MARKER = '[pdf-rider-ci] Submitted by the PDF Rider release pipeline.';
const REACHED_CERTIFICATION = new Set(['Certification', 'Release', 'Publishing', 'PendingPublication', 'Published']);

function parseArgs(argv) {
  const opts = { dryRun: false, packageOnly: false, replacePending: false, commit: true, pollMinutes: 30 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--dry-run': opts.dryRun = true; break;
      case '--package-only': opts.packageOnly = true; break;
      case '--replace-pending': opts.replacePending = true; break;
      case '--no-commit': opts.commit = false; break;
      case '--msix': opts.msix = val(); break;
      case '--tag': opts.tag = val(); break;
      case '--release-notes': opts.releaseNotes = val(); break;
      case '--poll-minutes': {
        const v = val();
        opts.pollMinutes = Number(v);
        if (!Number.isFinite(opts.pollMinutes) || opts.pollMinutes < 0) throw new Error(`--poll-minutes needs a number of minutes, got '${v}'`);
        break;
      }
      case '--out': opts.out = val(); break;
      case '--help': case '-h': opts.help = true; break;
      default: throw new Error(`unknown option ${a}`);
    }
  }
  return opts;
}

// What to do with the app's pending submission before creating ours.
// Returns { action: 'none' | 'delete' | 'fail', reason }.
function decidePending(pending, { prefix, replacePending }) {
  if (!pending) return { action: 'none' };
  const ours = (typeof pending.friendlyName === 'string' && pending.friendlyName.startsWith(prefix))
    || (typeof pending.notesForCertification === 'string' && pending.notesForCertification.includes(PIPELINE_MARKER));
  const who = ours ? `created by this pipeline ("${pending.friendlyName}")` : `not created by this pipeline (friendly name "${pending.friendlyName || ''}")`;
  const s = pending.status;
  if (IN_FLIGHT_STATES.has(s)) {
    return { action: 'fail', reason: `Submission ${pending.id} is ${s} (${who}). The Store allows one pending submission and this one cannot be deleted while it is in progress: wait until it is published (or failed), then run "Publish to Microsoft Store" with this tag.` };
  }
  if (DRAFT_STATES.has(s) || FAILED_STATES.has(s)) {
    if (ours) return { action: 'delete', reason: `deleting submission ${pending.id} (${s}), ${who}` };
    if (replacePending) return { action: 'delete', reason: `deleting submission ${pending.id} (${s}), ${who}, as asked by --replace-pending` };
    return { action: 'fail', reason: `Submission ${pending.id} is ${s} and was ${who}; it may hold changes made in Partner Center. Delete it in Partner Center, or rerun "Publish to Microsoft Store" with "replace_pending" checked to let the pipeline delete it.` };
  }
  return { action: 'fail', reason: `Submission ${pending.id} has an unexpected status "${s}".` };
}

// Human-readable lines for statusDetails (errors, warnings, certification reports).
function describeStatusDetails(details) {
  if (!details) return [];
  const out = [];
  for (const e of details.errors || []) out.push(`ERROR ${e.code}: ${e.details}`);
  for (const w of details.warnings || []) out.push(`WARNING ${w.code}: ${w.details}`);
  for (const r of details.certificationReports || []) out.push(`Certification report ${r.date}: ${r.reportUrl}`);
  return out;
}

// Known causes of the opaque CommitFailed "InvalidState ... cannot be exposed via API".
const INVALID_STATE_HINTS = [
  'A Partner Center-only page of the submission is incomplete or invalid (Properties, Age ratings, Pricing and availability, Submission options): open the submission in Partner Center to see the red items.',
  'A listing language declared by the package has no listing, or a listing is missing a required field (description, at least one screenshot) or has an image that failed processing.',
  'A listing exists for a language that is not in any package and is in an inconsistent state in Partner Center (e.g. added, removed and re-added).',
  'The product name in a listing title is not a name reserved for this app.',
];

function loadModel(opts, repoRoot = REPO_ROOT) {
  const model = L.loadListings(repoRoot);
  const checked = L.validate(model, { checkFiles: !opts.packageOnly });
  // Package only: the listings are not sent, so their problems must not block a release.
  const errors = opts.packageOnly ? [] : checked.errors;
  const warnings = opts.packageOnly ? [] : checked.warnings;
  const whatsNew = opts.releaseNotes ? L.whatsNewFromReleaseNotes(fs.readFileSync(opts.releaseNotes, 'utf8')) : null;
  const notesFile = path.join(model.listingRoot, 'certification-notes.txt');
  const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8').trim() : '';
  const certificationNotes = `${notes}\n\n${PIPELINE_MARKER}`.trim();
  const packageLanguages = L.manifestLanguages(repoRoot);
  return { model, errors, warnings, whatsNew, certificationNotes, packageLanguages };
}

function friendlyNameFor(prefix, tag) {
  return `${prefix} ${tag || 'manual'} ${new Date().toISOString().slice(0, 16)}Z`;
}

async function dryRun(opts, log) {
  const { model, errors, warnings, whatsNew, certificationNotes, packageLanguages } = loadModel(opts);
  // A stand-in for the submission the API would clone from the last published one.
  const current = { id: 'DRY-RUN', applicationPackages: [{ fileName: 'previous.msix', fileStatus: 'Uploaded' }], listings: {} };
  const packagePath = opts.msix ? path.resolve(opts.msix) : null;
  const { submission, files } = L.mergeSubmission(current, model, {
    packagePath,
    whatsNew,
    certificationNotes,
    friendlyName: friendlyNameFor(model.config.friendlyNamePrefix, opts.tag),
    updateListing: !opts.packageOnly,
    packageLanguages,
  });
  const summary = L.summarize(submission);
  const totalBytes = files.reduce((s, f) => s + fs.statSync(f.file).size, 0);
  log(JSON.stringify(summary, null, 2));
  log(`\nZip: ${files.length} files, ${(totalBytes / 1048576).toFixed(1)} MB`);
  for (const f of files) log(`  ${f.zipPath}`);
  if (whatsNew) {
    log(`\nWhat's new (default, ${[...(whatsNew.default || '')].length} chars):\n${whatsNew.default || '(none: kept as is)'}`);
    for (const [lang, t] of Object.entries(whatsNew.byLanguage)) log(`What's new (${lang}):\n${t}`);
  } else {
    log("\nWhat's new: no --release-notes, kept as is");
  }
  if (opts.out) {
    fs.mkdirSync(opts.out, { recursive: true });
    fs.writeFileSync(path.join(opts.out, 'payload.json'), JSON.stringify(submission, null, 2));
    fs.writeFileSync(path.join(opts.out, 'summary.json'), JSON.stringify(summary, null, 2));
    fs.writeFileSync(path.join(opts.out, 'upload.zip'), buildZip(files));
    log(`\nWrote payload.json, summary.json and upload.zip to ${opts.out}`);
  }
  for (const w of warnings) log(`WARNING ${w}`);
  for (const e of errors) log(`ERROR ${e}`);
  log(errors.length ? `\nDry run: ${errors.length} error(s)` : '\nDry run: OK, no error');
  return errors.length ? 1 : 0;
}

// repoRoot: where store/listing, src/i18n and the manifest are read (tests use a copy).
async function submit(opts, { client, uploadZip, log, sleep, repoRoot = REPO_ROOT }) {
  const { model, errors, warnings, whatsNew, certificationNotes, packageLanguages } = loadModel(opts, repoRoot);
  for (const w of warnings) log(`WARNING ${w}`);
  if (errors.length) {
    for (const e of errors) log(`ERROR ${e}`);
    throw new Error(`listing validation failed (${errors.length} error(s)); nothing was sent to the Store`);
  }
  if (!opts.msix || !fs.existsSync(opts.msix)) throw new Error(`MSIX not found: ${opts.msix}`);
  const prefix = model.config.friendlyNamePrefix;

  log('Reading the app...');
  const app = await client.getApp();
  // Trailers need the advanced listing permission (true for apps created after May 2017).
  const trailers = app.hasAdvancedListingPermission !== false;
  if (!trailers && !opts.packageOnly) log('WARNING the app has no hasAdvancedListingPermission: trailers are skipped');
  const pendingRef = app.pendingApplicationSubmission;
  if (pendingRef && pendingRef.id) {
    const pending = await client.getSubmission(pendingRef.id);
    const decision = decidePending(pending, { prefix, replacePending: opts.replacePending });
    if (decision.action === 'fail') throw new Error(decision.reason);
    log(decision.reason);
    await client.deleteSubmission(pending.id);
  }

  log('Creating a submission (a copy of the last published one)...');
  const created = await client.createSubmission();
  const id = created.id;
  log(`Submission ${id} created`);
  try {
    const { submission, files } = L.mergeSubmission(created, model, {
      packagePath: path.resolve(opts.msix),
      whatsNew,
      certificationNotes,
      friendlyName: friendlyNameFor(prefix, opts.tag),
      updateListing: !opts.packageOnly,
      packageLanguages,
      trailers,
    });
    // Documented order: update the submission data, then upload the zip, then commit.
    const uploadUrl = created.fileUploadUrl;
    delete submission.fileUploadUrl;
    log('Updating the submission...');
    const updated = await client.updateSubmission(id, submission);
    for (const line of describeStatusDetails(updated && updated.statusDetails)) log(`  ${line}`);
    log(`Uploading ${files.length} files...`);
    await uploadZip(uploadUrl, buildZip(files));
  } catch (err) {
    // Our draft is useless half-filled: remove it so the next run starts clean.
    log(`Failed before commit, deleting draft ${id}`);
    await client.deleteSubmission(id).catch((e) => log(`  could not delete draft ${id}: ${e.message}`));
    throw err;
  }

  if (!opts.commit) {
    log(`--no-commit: submission ${id} left as a draft in Partner Center`);
    return 0;
  }
  log('Committing...');
  await client.commitSubmission(id);
  return pollStatus(client, id, { minutes: opts.pollMinutes, log, sleep });
}

async function pollStatus(client, id, { minutes, log, sleep, intervalMs = 30000 }) {
  const deadline = Date.now() + minutes * 60000;
  let last = '';
  for (;;) {
    const st = await client.getStatus(id);
    if (st.status !== last) {
      log(`Status: ${st.status}`);
      last = st.status;
    }
    if (st.status === 'CommitFailed' || FAILED_STATES.has(st.status)) {
      const lines = describeStatusDetails(st.statusDetails);
      for (const line of lines) log(`  ${line}`);
      if (lines.some((l) => /InvalidState/.test(l))) {
        log('  The Store did not expose the cause. Known causes:');
        for (const h of INVALID_STATE_HINTS) log(`  - ${h}`);
      }
      throw new Error(`submission ${id} ended in ${st.status}`);
    }
    if (REACHED_CERTIFICATION.has(st.status)) {
      for (const line of describeStatusDetails(st.statusDetails)) log(`  ${line}`);
      log(`Submission ${id} is in ${st.status}. Certification usually takes up to 3 business days; it then publishes automatically.`);
      return 0;
    }
    if (Date.now() > deadline) {
      // A commit that never left PendingCommit/CommitStarted reached nothing: fail so the
      // release shows it (commits can hang there, msstore-cli issue #29). Past the commit,
      // the Store carries on by itself.
      if (st.status === 'PendingCommit' || st.status === 'CommitStarted') {
        throw new Error(`submission ${id} is still ${st.status} after ${minutes} min: the commit did not go through. Check it in Partner Center (delete it there if it stays stuck), then rerun "Publish to Microsoft Store" with this tag.`);
      }
      log(`Still ${st.status} after ${minutes} min; the submission continues on the Store side. Follow it in Partner Center.`);
      return 0;
    }
    await sleep(intervalMs);
  }
}

async function main() {
  const log = (s) => console.log(s);
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  if (opts.help) {
    log(fs.readFileSync(SCRIPT, 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
    return 0;
  }
  if (opts.dryRun) return dryRun(opts, log);

  const env = process.env;
  const missing = ['MICROSOFT_STORE_TENANT_ID', 'MICROSOFT_STORE_CLIENT_ID', 'MICROSOFT_STORE_CLIENT_SECRET', 'STORE_APP_ID'].filter((k) => !env[k]);
  if (missing.length) {
    console.error(`Missing environment: ${missing.join(', ')}`);
    return 2;
  }
  if (!/^9[A-Z0-9]{11}$/.test(env.STORE_APP_ID)) {
    console.error(`Invalid STORE_APP_ID '${env.STORE_APP_ID}'`);
    return 2;
  }
  const { createClient, uploadZip } = await import('./store-api.js');
  const client = createClient({
    tenantId: env.MICROSOFT_STORE_TENANT_ID,
    clientId: env.MICROSOFT_STORE_CLIENT_ID,
    clientSecret: env.MICROSOFT_STORE_CLIENT_SECRET,
    appId: env.STORE_APP_ID,
    log,
  });
  try {
    return await submit(opts, { client, uploadZip, log, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
  } catch (e) {
    console.error(`::error::${e.message}`);
    return 1;
  }
}

// Run main() only when this file is the command (tests import it). Compare real paths,
// case-insensitively on Windows: a mismatch would end the CI step "successfully"
// without submitting anything.
function isCommand(argv1) {
  if (!argv1) return false;
  const real = (p) => {
    const r = fs.realpathSync(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  try {
    return real(path.resolve(argv1)) === real(SCRIPT);
  } catch {
    return false;
  }
}

if (isCommand(process.argv[1])) {
  main().then((code) => { process.exitCode = code; });
}

export { PIPELINE_MARKER, parseArgs, decidePending, describeStatusDetails, submit, pollStatus, dryRun };
