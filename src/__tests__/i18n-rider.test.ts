import { describe, it, expect } from "vitest";
import { RIDER_EN, RIDER_TRANSLATIONS, type RiderStrings } from "../i18n-rider";
import { LANGUAGES } from "../settings";
import { getTranslations, plural } from "../i18n";

const KEYS = Object.keys(RIDER_EN) as (keyof RiderStrings)[];
const placeholders = (s: string) => [...s.matchAll(/\{\w+\}/g)].map(m => m[0]).sort();

describe("redesign strings in the 20 languages", () => {
  const others = LANGUAGES.map(l => l.code).filter(c => c !== "en");

  it("translates every new string in every language", () => {
    expect(others).toHaveLength(19);
    for (const lang of others) {
      const t = RIDER_TRANSLATIONS[lang];
      expect(t, lang).toBeTruthy();
      const missing = KEYS.filter(k => !t[k] && t[k] !== "");
      expect(missing, lang).toEqual([]);
    }
  });

  it("keeps the placeholders of the English strings", () => {
    for (const lang of others) {
      for (const k of KEYS) {
        const v = RIDER_TRANSLATIONS[lang][k]!;
        // Singular forms may spell the number out ("one file").
        if (k.endsWith("One")) {
          expect(placeholders(v).every(p => placeholders(RIDER_EN[k]).includes(p)), `${lang}.${k}`).toBe(true);
        } else {
          expect(placeholders(v), `${lang}.${k}`).toEqual(placeholders(RIDER_EN[k]));
        }
      }
    }
  });

  it("keeps rail labels short enough for two lines of the 88 px rail", () => {
    for (const lang of others) {
      for (const k of ["railRead", "railPresent"] as const) {
        expect(RIDER_TRANSLATIONS[lang][k]!.length, `${lang}.${k}`).toBeLessThanOrEqual(22);
      }
    }
  });

  it("picks plural forms with the language's own rules", () => {
    const en = getTranslations("en");
    expect(plural(en, "mergeFilesOne", "mergeFilesOther", 1)).toBe("1 file");
    expect(plural(en, "mergeFilesOne", "mergeFilesOther", 3)).toBe("3 files");
    const fr = getTranslations("fr");
    expect(fr.lang).toBe("fr");
    // French treats 0 and 1 as singular.
    expect(plural(fr, "mergeFilesOne", "mergeFilesOther", 0)).toBe(fr.mergeFilesOne!.replace("{n}", "0"));
  });
});
