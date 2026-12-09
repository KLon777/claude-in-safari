#!/usr/bin/env python3
"""Builds ONE signing wizard for every language: tools/sign-wizard.template.applescript + tools/i18n/<lang>/wizard.json
-> build/wizards/sign-wizard.applescript. The wizard picks its language at run time (the system's language list, or CIS_LANG);
a string missing from a language falls back to English. A new language is a new folder tools/i18n/<lang>/ (see tools/i18n/check.py);
its wizard.json has the same keys as en's (a missing key only means that string shows in English).
Usage: python3 tools/gen_wizard.py"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
I18N = os.path.join(ROOT, "tools", "i18n")
META = json.load(open(os.path.join(I18N, "_meta.json"), encoding="utf-8"))
FALLBACK = META["fallback"]


def load():
    S = {}
    for lang in META["order"]:
        p = os.path.join(I18N, lang, "wizard.json")
        if os.path.exists(p):
            S[lang] = json.load(open(p, encoding="utf-8"))
    assert FALLBACK in S, "tools/i18n/%s/wizard.json is required (the fallback language)" % FALLBACK
    for lang, d in S.items():
        extra = set(d) - set(S[FALLBACK])
        assert not extra, "%s/wizard.json has keys that the fallback lacks: %s" % (lang, sorted(extra))
    return S


def lit(s):
    """AppleScript string content: escape quotes and turn newlines into `" & return & "`."""
    return s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", '" & return & "')


def handler(S):
    """`on s(k)`: the string for key k in the current language (property lang), English when that language lacks it."""
    out = ["on s(k)"]
    for lang in [l for l in S if l != FALLBACK] + [FALLBACK]:
        out.append('\tif lang is "%s" then' % lang if lang != FALLBACK else "\t-- fallback")
        for k, v in S[lang].items():
            out.append('\t\tif k is "%s" then return "%s"' % (k, lit(v)))
        if lang != FALLBACK:
            out.append("\tend if")
    out.append('\treturn "[" & k & "]"')
    out.append("end s")
    return "\n".join(out)


def build():
    S = load()
    t = open(os.path.join(ROOT, "tools", "sign-wizard.template.applescript"), encoding="utf-8").read()
    t = re.sub(r'"@@(\w+)@@"', lambda m: '(my s("%s"))' % m.group(1), t)
    assert "@@" not in t.replace("@@LANGS@@", "").replace("@@HANDLER@@", ""), "placeholder left in a string"
    t = t.replace("@@LANGS@@", ", ".join('"%s"' % l for l in S)).replace("@@HANDLER@@", handler(S))
    out = os.path.join(ROOT, "build", "wizards")
    os.makedirs(out, exist_ok=True)
    p = os.path.join(out, "sign-wizard.applescript")
    open(p, "w", encoding="utf-8").write(t)
    return p


if __name__ == "__main__":
    print(build())
