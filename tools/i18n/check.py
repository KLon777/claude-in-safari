#!/usr/bin/env python3
"""Before a release: for every language in tools/i18n/_meta.json, lists the files and keys it lacks compared with the fallback
language (what will show in English instead). Only warns, never fails. Usage: python3 tools/i18n/check.py"""
import json, os

I18N = os.path.dirname(os.path.abspath(__file__))
META = json.load(open(os.path.join(I18N, "_meta.json"), encoding="utf-8"))
FALLBACK = META["fallback"]
FILES = ["wizard.json", "dmg-readme.txt", "site.json", "readme.md", "ext.json"]
JSON_FILES = ["wizard.json", "site.json"]
bad = 0
for lang in META["order"]:
    if lang == FALLBACK:
        continue
    for f in FILES:
        p = os.path.join(I18N, lang, f)
        if not os.path.exists(p):
            print("%s: %s is missing (English is used)" % (lang, f)); bad += 1
            continue
        if f == "ext.json": # sections of keys: popup, pill, acts
            have = json.load(open(p, encoding="utf-8")); want = json.load(open(os.path.join(I18N, FALLBACK, f), encoding="utf-8"))
            for sec in want:
                for k in want[sec]:
                    if k not in have.get(sec, {}):
                        print("%s: ext.json %s lacks %r (English is used)" % (lang, sec, k)); bad += 1
            continue
        if f in JSON_FILES:
            have = json.load(open(p, encoding="utf-8")); want = json.load(open(os.path.join(I18N, FALLBACK, f), encoding="utf-8"))
            for k in want:
                if k not in have:
                    print("%s: %s lacks the key %r (English is used)" % (lang, f, k)); bad += 1
            for k in have:
                if k not in want:
                    print("%s: %s has the key %r that %s lacks" % (lang, f, k, FALLBACK)); bad += 1
            if f == "site.json":
                for k in ("grid", "steps"):
                    if k in have and k in want and len(have[k]) != len(want[k]):
                        print("%s: site.json %s has %d items, %s has %d" % (lang, k, len(have[k]), FALLBACK, len(want[k]))); bad += 1
    for key in ("names", "html_lang"):
        if lang not in META.get(key, {}):
            print("%s: _meta.json lacks %s" % (lang, key)); bad += 1
print("i18n: %d language(s), %d warning(s)" % (len(META["order"]), bad))
