/* SPDX-License-Identifier: MIT */
/* creation_text.inc.c - pure text helpers for created fighters (no game calls; tested offline by test_creation.c).
 * The text is the UE export of FLuxProfileData: "(Key=Value,Key=(...),...)". Values may be quoted strings. */

/* end of the value starting at v: the next top-level ',' or ')' (quotes and nested parentheses respected) */
static wchar_t *cr_value_end(wchar_t *v) {
    int depth = 0, q = 0;
    for (; *v; v++) {
        if (q) { if (*v == L'"') q = 0; continue; }
        if (*v == L'"') q = 1;
        else if (*v == L'(') depth++;
        else if (*v == L')') { if (!depth) return v; depth--; }
        else if (*v == L',' && !depth) return v;
    }
    return v;
}

/* the key `key` (",Name=" form) at the top level of the outer struct only */
static wchar_t *cr_find_top(wchar_t *w, const wchar_t *key) {
    int depth = 0, q = 0; size_t n = wcslen(key);
    for (wchar_t *p = w; *p; p++) {
        if (q) { if (*p == L'"') q = 0; continue; }
        if (*p == L'"') q = 1;
        else if (*p == L'(') depth++;
        else if (*p == L')') depth--;
        else if (depth == 1 && !wcsncmp(p, key, n)) return p;
    }
    return NULL;
}

/* removes ",Key=(...)" (key given with its "("); returns the removed length */
static size_t cr_strip_field(wchar_t *w, const wchar_t *key) {
    wchar_t *p = cr_find_top(w, key); if (!p) return 0;
    wchar_t *q = p + wcslen(key); int d = 1, qt = 0;
    while (*q && d) {
        if (qt) { if (*q == L'"') qt = 0; }
        else if (*q == L'"') qt = 1;
        else if (*q == L'(') d++;
        else if (*q == L')') d--;
        q++;
    }
    size_t n = (size_t)(q - p); memmove(p, q, (wcslen(q) + 1) * sizeof(wchar_t)); return n;
}

/* removes ",Key=value" (to the next top-level ',' or ')'); returns the removed length */
static size_t cr_strip_scalar(wchar_t *w, const wchar_t *key) {
    wchar_t *p = cr_find_top(w, key); if (!p) return 0;
    wchar_t *q = cr_value_end(p + wcslen(key));
    size_t n = (size_t)(q - p); memmove(p, q, (wcslen(q) + 1) * sizeof(wchar_t)); return n;
}

/* the fields never sent: the picture, who made it, when, and the save slot */
static void cr_strip_private(wchar_t *w) {
    cr_strip_field(w, L",thumbnailTextureParam=(");
    cr_strip_scalar(w, L",lastModified=");
    cr_strip_scalar(w, L",authorId=");
    cr_strip_scalar(w, L",authorsName=");
    cr_strip_scalar(w, L",ID=");
}

/* the same shape rules as the server and the bridge: printable ASCII, balanced, paths only under /Game/, no private fields */
static int cr_text_ok(const wchar_t *w) {
    if (!w || !*w || wcslen(w) > 98304) return 0;
    if (wcsstr(w, L"thumbnailTextureParam=") || wcsstr(w, L"authorId=") || wcsstr(w, L"authorsName=") || wcsstr(w, L"lastModified=")) return 0;
    int depth = 0, q = 0;
    for (const wchar_t *p = w; *p; p++) {
        if (*p < 0x20 || *p > 0x7e) return 0;
        if (*p == L'"') { q = !q; continue; }
        if (q) continue;
        if (*p == L'(') depth++;
        else if (*p == L')' && --depth < 0) return 0;
        if (*p == L'/' && p > w && (p[-1] == L'=' || p[-1] == L'(' || p[-1] == L',')) {
            if (wcsncmp(p, L"/Game/", 6)) return 0;
            for (const wchar_t *e = p; *e && *e != L',' && *e != L')'; e++)
                if (!iswalnum(*e) && *e != L'_' && *e != L'/' && *e != L'.') return 0;
        }
    }
    return depth == 0 && !q;
}

/* "<lit><int>" at *pp: advances past both; 0 if the text differs (wcstol: no full-string scan, unlike swscanf on 2 MB) */
static int cr_lit_int(const wchar_t **pp, const wchar_t *lit, int *v) {
    size_t n = wcslen(lit);
    if (wcsncmp(*pp, lit, n)) return 0;
    wchar_t *e; long x = wcstol(*pp + n, &e, 10);
    if (e == *pp + n) return 0;
    *v = (int)x; *pp = e; return 1;
}

/* the thumbnail of a full export ("thumbnailTextureParam=(SizeX=w,SizeY=h,Pixels=((B=..,G=..,R=..,A=..),...))") as raw
 * BGRA into out (cap bytes); returns the pixel count, 0 if absent, malformed or too big */
static int cr_thumb_parse(const wchar_t *w, int *pw, int *ph, unsigned char *out, size_t cap) {
    const wchar_t *p = wcsstr(w, L"thumbnailTextureParam=("); if (!p) return 0;
    p += 23;
    int sx = 0, sy = 0;
    if (!cr_lit_int(&p, L"SizeX=", &sx) || !cr_lit_int(&p, L",SizeY=", &sy) || sx <= 0 || sy <= 0 || sx > 1024 || sy > 1024) return 0;
    size_t n = (size_t)sx * (size_t)sy;
    if (n * 4 > cap) return 0;
    if (wcsncmp(p, L",Pixels=(", 9)) return 0;
    p += 9;
    for (size_t i = 0; i < n; i++) {
        int b, g, r, a;
        if (i && *p++ != L',') return 0;
        if (!cr_lit_int(&p, L"(B=", &b) || !cr_lit_int(&p, L",G=", &g) || !cr_lit_int(&p, L",R=", &r) || !cr_lit_int(&p, L",A=", &a) || *p++ != L')') return 0;
        out[i * 4] = (unsigned char)b; out[i * 4 + 1] = (unsigned char)g; out[i * 4 + 2] = (unsigned char)r; out[i * 4 + 3] = (unsigned char)a;
    }
    *pw = sx; *ph = sy;
    return (int)n;
}
