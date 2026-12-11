# Audit Hardening & Automatic Amazon Link Queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden security, fix correctness/performance bottlenecks from the 2-pass audit, and build an automatic Amazon link queue (`extension/` DOM bridge + dual Claude/ChatGPT AI) where employees only confirm photos, confirm price, and enter EAN before creating inactive Allegro offers.

**Architecture:** All work lives exclusively on the local branch `local/audit-auto-queue` (no `git push`, preserving `origin` and the work PC). Database changes are strictly additive (`20261211020000_security_and_perf_hardening.sql`) with zero breaking RPC changes; queue progress is persisted in `drafts.source_data.autoQueue` and EAN is stored directly in `drafts.parameters`. A Manifest V3 extension copy in `extension/` reads live Amazon DOM (including PLN price, brand, bullets, specs, and hi-res photos) whenever server-side fetch is blocked, feeding a sequential browser-driven queue orchestrator and an inline 3-step Quick Review card (`Photos + Price + EAN`) in `/drafts`.

**Tech Stack:** Next.js 16.5.1 (App Router, Server Actions, Route Handlers), React 19.3.1, TypeScript 5, Supabase (`@supabase/ssr`, Postgres RLS, Vault, Storage), Zod 4, Sharp, Vitest 5, Chrome Extension Manifest V3.

**Spec:** `docs/superpowers/specs/2026-12-11-audit-and-auto-queue-design.md`

## Global Constraints

- Work strictly on local git branch `local/audit-auto-queue`; **never** run `git push` to `origin`.
- Read relevant Next.js 16 docs in `node_modules/next/dist/docs/` before modifying Next.js config, route handlers, or server components (`AGENTS.md` rule).
- Preserve `GaleriaAmazon-Chrome-2.8.3/` untouched; develop extension changes only in `extension/`.
- Never solve, click through, wait out, or bypass any CAPTCHA or anti-bot gate on Amazon; if `#productTitle` is unavailable in the tab DOM, close the tab and report an error for that item without halting the rest of the queue.
- Keep existing Postgres RPC signatures (`approve_draft`, `confirm_image_review`, `return_draft_for_fix`) and existing column types 100% backwards-compatible.
- Offer rules: Polish UI copy, `UPPERCASE` title ≤ 75 chars, max 16 images per draft (single upload ≤ 4 MB), PLN-only purchases (`VAT 23%`), margin thresholds `20%` (< 500 PLN) / `15%` (500–999.99 PLN) / `10%` (≥ 1000 PLN) and `MIN_PROFIT_NET = 10` PLN, draft approval creates `INACTIVE` Allegro offers (`CREATED_INACTIVE`).

## Review Focus

1. **Amazon product priced in EUR/USD (e.g. `amazon.de` link in batch queue):** Must not treat foreign currency as PLN or abort the whole queue; saves fetched facts/images/AI content with `purchaseGross: null` and flags missing PLN purchase cost for human entry (tested in Task 4).
2. **EAN/GTIN pasted with spaces/hyphens (`590 1234-123457`) or mistyped check digit (`5901234123458`):** Strips formatting characters before GS1 modulo-10 validation and rejects invalid check digits before hitting Allegro (tested in Task 2).
3. **Amazon gallery mixing < 300×300 px badge sprites with hi-res photos during batch upload:** Skips individual too-small/unreachable URLs and saves remaining valid images instead of failing the whole batch request with 422 (tested in Task 4).
4. **Hostile/dirty Amazon description containing `</dane_produktu>`, `</produkt>`, external URL (`https://sklep.pl`), or email:** Escapes XML closing tags in AI prompts and flags external URLs/emails in `validateOfferContent` (tested in Task 2).
5. **IEEE-754 float precision edge cases (`1.15`, `2.3`, `19.99` at `precision: 2`):** `checkParam` accepts valid 2-decimal values without false rounding rejection while rejecting `1.155` (tested in Task 2).

---

### Task 1: Dependencies, Env Template, Safe URL Helper, Security Headers & Additive SQL Migration

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `.gitignore`
- Create: `.env.example`
- Modify: `next.config.ts`
- Create: `src/lib/safeUrl.ts`
- Test: `src/lib/safeUrl.test.ts`
- Create: `supabase/migrations/20261211020000_security_and_perf_hardening.sql`
- Modify: `supabase/tests/rls_matrix.sql`

**Interfaces:**
- Produces:
  - `safeHttpsUrl(raw: string | null | undefined): string | null` in `src/lib/safeUrl.ts`

- [ ] **Step 1: Install dependencies, fix `npm audit` advisory, and move `shadcn` to `devDependencies`**

Move `"shadcn": "^4.24.1"` from `dependencies` to `devDependencies` in `package.json`, then run `npm install && npm audit fix` so `node_modules/` is populated (giving access to `node_modules/next/dist/docs/`) and `GHSA-mrhx-c7xc-m3w5` (`zod <4.6.6` in `@vercel/cli-config`) is resolved.

Run: `npm audit`
Expected: `found 0 vulnerabilities`

- [ ] **Step 2: Read Next.js 16 headers documentation in `node_modules/next/dist/docs/`**

Inspect `headers` configuration docs under `node_modules/next/dist/docs/` per `AGENTS.md` before editing `next.config.ts`.

- [ ] **Step 3: Write failing test for `safeHttpsUrl` in `src/lib/safeUrl.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { safeHttpsUrl } from './safeUrl';

describe('safeHttpsUrl', () => {
  it('przepuszcza poprawne adresy https i odrzuca javascript:, data:, http: oraz błędne ciągi', () => {
    expect(safeHttpsUrl('https://www.amazon.pl/dp/B0ABCDEFGH')).toBe('https://www.amazon.pl/dp/B0ABCDEFGH');
    expect(safeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpsUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHttpsUrl('http://example.com')).toBeNull();
    expect(safeHttpsUrl('')).toBeNull();
    expect(safeHttpsUrl(null)).toBeNull();
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run src/lib/safeUrl.test.ts`
Expected: FAIL (`Cannot find module './safeUrl'`)

- [ ] **Step 5: Implement `safeHttpsUrl` in `src/lib/safeUrl.ts`, `.env.example`, `.gitignore`, and security headers in `next.config.ts`**

- `src/lib/safeUrl.ts`: parse trimmed string with `new URL(raw)`, return `u.href` only if `u.protocol === 'https:' && !u.username && !u.password`, else `null`.
- `.gitignore`: add `!.env.example` after `.env*`.
- `.env.example`: list empty keys (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL`, `ALLEGRO_USER_AGENT`, `ALLEGRO_1_CLIENT_ID`, `ALLEGRO_1_CLIENT_SECRET`, `ALLEGRO_1_REDIRECT_URI`, `ALLEGRO_2_CLIENT_ID`, `ALLEGRO_2_CLIENT_SECRET`, `ALLEGRO_2_REDIRECT_URI`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ANTHROPIC_FAST_MODEL`, `OPENAI_OAUTH_CLIENT_ID`, `OPENAI_OAUTH_CLIENT_SECRET`, `OPENAI_OAUTH_REDIRECT_URI`, `OPENAI_MODEL`, `NEXT_PUBLIC_CHATGPT_HELPER_URL`).
- `next.config.ts`: add `async headers()` applying to `/(.*)`:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https://*.supabase.co wss://*.supabase.co http://127.0.0.1:47615 http://localhost:47615; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` (omit `'unsafe-eval'` when `process.env.NODE_ENV === 'production'`, and add `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` in production).

- [ ] **Step 6: Create additive SQL hardening migration `supabase/migrations/20261211020000_security_and_perf_hardening.sql` and update `supabase/tests/rls_matrix.sql`**

Include in `20261211020000_security_and_perf_hardening.sql` (without altering any RPC signatures):
1. `create extension if not exists pg_trgm with schema extensions;` (or `public` fallback) and `CHECK` constraints on `drafts` & `offers` (`amazon_url is null or amazon_url ~ '^https://'`, `pg_column_size(source_data) <= 250000`, `pg_column_size(content) <= 150000`, `pg_column_size(parameters) <= 150000` using `NOT VALID` + `VALIDATE CONSTRAINT`).
2. Replace `private.guard_image_write()` to require `new.storage_path ~ ('^' || d.allegro_account_id::text || '/' || d.id::text || '/[0-9a-f-]+\.jpg$')` (and same for `original_path` when non-null), blocking `..` traversal.
3. Replace `private.storage_account_ok(object_name text)` to join `public.team_memberships` and require `object_name ~ '^[0-9a-f-]+/[0-9a-f-]+/[0-9a-f-]+\.jpg$'`; recreate `images_storage_update` with explicit `with check (bucket_id = 'product-images' and private.storage_account_ok(name))`.
4. Add trigger `private.guard_profile_write()` preventing `authenticated`/`anon` from modifying `profiles.email`, and trigger `private.guard_last_full_access()` `AFTER UPDATE OR DELETE ON public.team_memberships` raising `42501` if zero rows remain with `role in ('manager', 'admin')`.
5. Split `memberships_admin`, `access_admin`, `defaults_admin` from `FOR ALL` into separate `FOR INSERT`, `FOR UPDATE`, `FOR DELETE` policies.
6. Replace `private.bump_image_set_version()` to check `current_user in ('authenticated', 'anon')` instead of deprecated `auth.role()`, replace `private.calculation_matches(d)` to verify numeric regex before `::numeric` cast, and update `private.store_allegro_tokens` to lock `FOR UPDATE` and append `'_' || gen_random_uuid()::text` to Vault secret names.
7. Create indexes: `offers_title_trgm_idx` (GIN `gin_trgm_ops`), `offers_account_updated_idx`, `offers_account_status_offer_no_idx`, `offers_account_own_idx`, `image_reviews_draft_ver_idx`, `work_events_draft_idx`, `allegro_operations_draft_idx`, `approvals_subject_idx`, `account_access_account_idx`.
8. In `supabase/tests/rls_matrix.sql`, add assertions that `storage_path` containing `..` and `drafts.amazon_url = 'javascript:alert(1)'` and deleting the last full-access member are rejected.

- [ ] **Step 7: Run tests and typecheck**

Run: `npx vitest run src/lib/safeUrl.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json .gitignore .env.example next.config.ts src/lib/safeUrl.ts src/lib/safeUrl.test.ts supabase/migrations/20261211020000_security_and_perf_hardening.sql supabase/tests/rls_matrix.sql
git commit -m "sec: nagłówki bezpieczeństwa, safeHttpsUrl, npm audit i migracja utwardzająca SQL"
```

---

### Task 2: Domain Logic Fixes & Helpers (Float Precision, GTIN/EAN, Auto-Params, Content & Prompt Guards, Zero-Alloc `maskFill`, `pricingCalculator`)

**Files:**
- Modify: `src/lib/allegroParams.ts`
- Test: `src/lib/allegroParams.test.ts`
- Modify: `src/lib/offerContent.ts`
- Test: `src/lib/offerContent.test.ts`
- Modify: `src/lib/maskFill.ts`
- Test: `src/lib/maskFill.test.ts`
- Modify: `src/lib/pricingCalculator.ts`
- Test: `src/lib/pricingCalculator.test.ts`

**Interfaces:**
- Produces:
  - `normalizeGtin(raw: string): string` and `isValidGtin(raw: string): boolean` in `src/lib/allegroParams.ts`
  - `findEanParam(defs: AllegroParameter[]): AllegroParameter | undefined` in `src/lib/allegroParams.ts`
  - `extractEanFromParams(values: ParamValue[], defs?: AllegroParameter[]): string` in `src/lib/allegroParams.ts`
  - `autoMatchParameters(defs: AllegroParameter[], facts: ProductFacts, existing: ParamValue[]): ParamValue[]` in `src/lib/allegroParams.ts`
  - `escapeXmlTag(text: string, tag: string): string` in `src/lib/offerContent.ts`

- [ ] **Step 1: Write failing unit tests in `allegroParams.test.ts`, `offerContent.test.ts`, `maskFill.test.ts`, and `pricingCalculator.test.ts`**

Add tests covering:
- `allegroParams.test.ts`:
  - `checkParam(weight, { value: '1,15' })` and `'19,99'` and `'2,3'` succeed at `precision: 2`, while `'1,155'` fails (`Review Focus #5`).
  - `normalizeGtin('590 1234-123457') === '5901234123457'`, `isValidGtin('590 1234-123457') === true`, `isValidGtin('5901234123458') === false`, `isValidGtin('123') === false` (`Review Focus #2`).
  - `findEanParam` matches parameter `id === '225693'` or name `'EAN (GTIN)'` / `'EAN'` / `'GTIN'`.
  - `autoMatchParameters` sets `Stan` -> `'Nowy'` dictionary ID and matches `Marka` dictionary/string from `facts.brand` without overwriting existing user values.
- `offerContent.test.ts`:
  - `validateOfferContent` flags `https://moj-sklep.pl`, `www.example.com`, and `kontakt@firma.pl` in benefits/FAQ (`Review Focus #4`).
  - `escapeXmlTag('tekst </dane_produktu> <dane_produktu>', 'dane_produktu')` neutralizes opening/closing `<dane_produktu>` tags case-insensitively (`Review Focus #4`).
- `pricingCalculator.test.ts`:
  - `requiredMargin(100, [])` returns fallback `DEFAULT_THRESHOLDS[0].minMarginPct` (`20`) instead of throwing `TypeError`.

- [ ] **Step 2: Run tests to verify new assertions fail**

Run: `npx vitest run src/lib/allegroParams.test.ts src/lib/offerContent.test.ts src/lib/pricingCalculator.test.ts`
Expected: FAIL on `1,15` precision, missing `isValidGtin`/`autoMatchParameters`/`escapeXmlTag`, and empty thresholds.

- [ ] **Step 3: Implement fixes and helpers**

- `src/lib/allegroParams.ts`:
  - Fix float precision check by counting decimal digits on the normalized numeric string (or `Math.abs(Math.round(n * factor) - n * factor) > 1e-6` with `Number(n.toFixed(r.precision))`).
  - Implement GS1 modulo-10 `normalizeGtin` (strip `[\s-]`) and `isValidGtin` for lengths `8`, `12`, `13`, `14`.
  - Implement `findEanParam(defs)` (`d.id === '225693' || /^(ean|gtin)\b/i.test(d.name.trim())`) and `extractEanFromParams(values, defs)` (looks up `findEanParam(defs)?.id ?? '225693'`).
  - Implement `autoMatchParameters(defs, facts, existing)`: preserves `existing`; auto-fills `Stan` (`/^stan$/i`, dictionary entry `'nowy'`), `Marka` (`/^marka$/i`, exact case-insensitive match of `facts.brand` in `dictionary`, or string value if `type === 'string'` / `customValuesEnabled`), and exact dictionary/numeric matches from `facts.specs` validated through `checkParam` with `origin: 'template'`.
- `src/lib/offerContent.ts`:
  - Export `escapeXmlTag(text: string, tag: string): string` replacing `new RegExp(\`</?\\s*${tag}\\b[^>]*>\`, 'gi')` with `[${tag}]`.
  - Extend `validateOfferContent` to check `all` for `/https?:\/\/|(?<!\p{L})www\.[a-z0-9-]+\.[a-z]{2,}/iu` (`'Treść zawiera adres strony internetowej'`) and `/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i` (`'Treść zawiera adres e-mail'`).
  - Escape `"` (`&quot;`) and `'` (`&#39;`) in `esc`.
- `src/lib/maskFill.ts`:
  - Inline the 4 neighbor checks (`x > 0`, `x + 1 < width`, `y > 0`, `y + 1 < height`) inside the scan and BFS loops with zero temporary array allocations.
- `src/lib/pricingCalculator.ts`:
  - Hoist `const PLN_FORMAT = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' })` to module scope; guard empty `thresholds` in `requiredMargin` and avoid copying/sorting when `thresholds === DEFAULT_THRESHOLDS`.

- [ ] **Step 4: Run tests to verify all pass**

Run: `npx vitest run src/lib/allegroParams.test.ts src/lib/offerContent.test.ts src/lib/maskFill.test.ts src/lib/pricingCalculator.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/allegroParams.ts src/lib/allegroParams.test.ts src/lib/offerContent.ts src/lib/offerContent.test.ts src/lib/maskFill.ts src/lib/pricingCalculator.ts src/lib/pricingCalculator.test.ts
git commit -m "fix: precyzja float, walidacja GTIN/EAN, auto-parametry, ochrona promptów i zero-alloc maskFill"
```

---

### Task 3: Server Core Hardening & Caching (`supabase.ts`, `accounts.ts`, `pricingServer.ts`, `allegroClient.ts`, `chatgptClient.ts`, `aiOfferGenerator.ts`)

**Files:**
- Modify: `src/lib/supabase.ts`
- Modify: `src/lib/accounts.ts`
- Modify: `src/lib/pricingServer.ts`
- Modify: `src/app/actions.ts`
- Modify: `src/lib/allegroClient.ts`
- Modify: `src/app/api/allegro/oauth/route.ts`
- Modify: `src/lib/chatgptClient.ts`
- Modify: `src/lib/aiOfferGenerator.ts`
- Test: `src/lib/serverHardening.test.ts`

**Interfaces:**
- Consumes: `escapeXmlTag` from `src/lib/offerContent.ts`
- Produces:
  - `completeAuthorization(state: string, code: string, userId: string, allowedAccountIds?: string[]): Promise<AllegroAccountRow>` in `src/lib/allegroClient.ts`
  - `runChatgptJob<T extends z.ZodType>(o: { kind: AiKind; system: string; user: string; schema: T; userId: string; draftId?: string | null; force?: boolean; label: string }): Promise<{ output: z.infer<T>; cached: boolean }>` in `src/lib/chatgptClient.ts`
  - `isAllowedOpenAiEndpoint(rawUrl: unknown): rawUrl is string` in `src/lib/chatgptPlan.ts` (pure helper testable without `server-only`)

- [ ] **Step 1: Write failing unit tests in `src/lib/serverHardening.test.ts`**

Test:
1. `isAllowedOpenAiEndpoint`: accepts `https://auth.openai.com/oauth/revoke`, rejects `http://auth.openai.com/...`, `https://evil.com/revoke`, and relative/non-string values.
2. In-memory TTL cache helper `TtlCache<K, V>` (`src/lib/ttlCache.ts`): returns cached value before expiry, evicts after TTL, and `delete(key)` invalidates immediately (used for Allegro account/token/category caches and per-user ChatGPT model cache so User A's model never leaks to User B).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/serverHardening.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement caching and OAuth/fetch hardening**

- Create `src/lib/ttlCache.ts` (`TtlCache<K, V>` with `get`, `set(key, val, ttlMs)`, `delete`, `clear`, max size bound `500`) and export `isAllowedOpenAiEndpoint` in `src/lib/chatgptPlan.ts`.
- `src/lib/supabase.ts`: wrap `getSession` in `cache()` from `'react'`; cache `supabaseAdmin()` singleton at module scope (keyed by `SUPABASE_SERVICE_ROLE_KEY` presence).
- `src/lib/accounts.ts` & `src/lib/pricingServer.ts`: wrap `getWorkspace` and `pricingSettings` in `cache()` from `'react'`.
- `src/app/actions.ts`: add `secure: process.env.NODE_ENV === 'production'` to `ACCOUNT_COOKIE`.
- `src/lib/allegroClient.ts` & `src/app/api/allegro/oauth/route.ts`:
  - Atomic OAuth state consumption: `admin.from('oauth_states').delete().eq('state', state).eq('user_id', userId).select('*').maybeSingle()`.
  - Verify `!allowedAccountIds || allowedAccountIds.includes(st.allegro_account_id)` before exchanging token; pass `s.accountIds` from `/api/allegro/oauth/route.ts`.
  - Add `signal: AbortSignal.timeout(15_000)` to `tokenRequest` and `/me`.
  - Cache `loadAccount` (TTL 60 s), decrypted `access_token` (TTL `Math.min(60_000, expiresAt - Date.now() - 120_000)`, evicted on `forceRefresh` or `store_allegro_tokens`), and `category` / `categoryParameters` (TTL 5 min).
- `src/lib/chatgptClient.ts`:
  - Atomic `chatgpt_oauth_states` delete+select with `.eq('user_id', userId)`.
  - Replace global `let modelCache` with `new TtlCache<string, string>()` keyed by `userId` (TTL 10 min).
  - Add `AbortSignal.timeout(15_000)` on `tokenRequest` and `/models`, `AbortSignal.timeout(110_000)` on `/responses`, and `isAllowedOpenAiEndpoint(disc.revocation_endpoint)` check in `disconnect()`.
  - Extract reusable `runChatgptJob<T>()` used by `generateOfferWithChatGPT`, `suggest-categories`, and `suggest-parameters`.
- `src/lib/aiOfferGenerator.ts`: wrap `factsToText(facts)` with `escapeXmlTag(..., 'dane_produktu')` in `offerPrompt`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/ttlCache.ts src/lib/chatgptPlan.ts src/lib/supabase.ts src/lib/accounts.ts src/lib/pricingServer.ts src/app/actions.ts src/lib/allegroClient.ts src/app/api/allegro/oauth/route.ts src/lib/chatgptClient.ts src/lib/aiOfferGenerator.ts src/lib/serverHardening.test.ts
git commit -m "sec(core): atomowe oauth_states, cache React/TTL per-user i limity czasu fetch"
```

---

### Task 4: Amazon Intake, Batch Image Upload, Allegro Sync Lease & Publisher Hardening

**Files:**
- Modify: `src/lib/amazonSource.ts`
- Test: `src/lib/amazonSource.test.ts`
- Modify: `src/app/api/amazon/import/route.ts`
- Modify: `src/app/api/drafts/[id]/images/route.ts`
- Modify: `src/lib/offerPublisher.ts`
- Modify: `src/lib/allegroImport.ts`
- Modify: `src/app/api/allegro/categories/route.ts`
- Modify: `src/lib/offers.ts`

**Interfaces:**
- Produces:
  - `ExtensionAmazonPayloadSchema` and `normalizeExtensionProduct(raw: z.infer<typeof ExtensionAmazonPayloadSchema>, link: AmazonLink): AmazonProduct` in `src/lib/amazonSource.ts`
  - `readBoundedBytes(res: Response, maxBytes: number): Promise<Buffer>` in `src/lib/amazonSource.ts`
  - `POST /api/amazon/import` accepting `{ url: string, fetch?: boolean, extensionProduct?: ExtensionAmazonPayload }`
  - `POST /api/drafts/[id]/images` accepting `{ sourceUrl: string } | { sourceUrls: string[] }` (returns `{ image }` for single or `{ images, skipped }` for batch)

- [ ] **Step 1: Write failing tests in `src/lib/amazonSource.test.ts`**

Add tests verifying:
1. `parseAmazonHtml` does NOT throw `RangeError` when HTML contains invalid numeric entities like `&#99999999;` or `&#55296;` (surrogates).
2. `normalizeExtensionProduct` parses `priceText: '149,99 zł'` to `{ price: 149.99, currency: 'PLN' }`, preserves `price: 29.99, currency: 'EUR'` when `priceText: '€29.99'` (`Review Focus #1`), cleans brand prefix `"Marka: Bosch"` -> `"Bosch"`, filters `photos` strictly to allowed HTTPS Amazon image hosts (`m.media-amazon.com`, `images-eu.ssl-images-amazon.com`, etc.), and strips HTML/control chars.
3. `readBoundedBytes` aborts and throws when response body exceeds `maxBytes` (even when `Content-Length` header is missing).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/amazonSource.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `amazonSource.ts`, `/api/amazon/import`, `/api/drafts/[id]/images`, `offerPublisher.ts`, `allegroImport.ts`, `offers.ts`, and `/api/allegro/categories`**

- `src/lib/amazonSource.ts`:
  - Guard numeric HTML entity decoding: only call `String.fromCodePoint(cp)` when `cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)`.
  - Implement `readBoundedBytes(res, maxBytes)` checking `Content-Length` upfront and summing streamed chunks up to `maxBytes` (cap `fetchAmazonProduct` HTML at `4 * 1024 * 1024`, and verify final `res.url` hostname matches `HOST`).
  - Export `AMAZON_IMAGE_HOST_RE = /^(?:[a-z0-9-]+\.)?(?:media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com)$/i`, `ExtensionAmazonPayloadSchema`, and `normalizeExtensionProduct`.
- `src/app/api/amazon/import/route.ts`:
  - Accept optional `extensionProduct: ExtensionAmazonPayloadSchema.optional()`. When provided, build `product = normalizeExtensionProduct(extensionProduct, link)` without server-fetching Amazon.
  - Query `amazon_sources` via two safe parallel `.eq()` queries (`.eq('url_normalized', link.url)` and `.eq('marketplace', link.marketplace).eq('asin', link.asin)`) instead of interpolated `.or(...)`.
- `src/app/api/drafts/[id]/images/route.ts`:
  - Use `readBoundedBytes(res, 15 * 1024 * 1024)` in `fetchAmazonImage` and `AMAZON_IMAGE_HOST_RE`.
  - In `toJpeg`, create a single `sharp(input, SHARP)` pipeline (call `.metadata()` on the base instance, validate `>= 300 x 300`, then `.autoOrient().flatten(...).resize(...).jpeg(...).toBuffer()`).
  - Check existing image count (`<= 16`) before inserting new images; on `replace` and `rotate`, set `allegro_url: null`, scope `.eq('draft_id', draft.id)`, and handle DB update errors (cleaning up uploaded file on failure).
  - Add batch branch `{ sourceUrls: z.array(z.string().max(1000)).min(1).max(10) }`: cap to remaining slots (`16 - existingCount`), process with concurrency 3, skip individual failed or `< 300x300` images (`skipped++`, `Review Focus #3`), insert valid images in order, and return `{ images: inserted, skipped }`.
  - In `PATCH` reorder, validate `new Set(b.order).size === have.size` to reject duplicate UUIDs.
- `src/lib/offerPublisher.ts`:
  - Select `id, storage_path, allegro_url` from `draft_images`; upload with bounded concurrency `4`, reusing `img.allegro_url` when already set and persisting newly returned Allegro URLs back to `draft_images.allegro_url`.
  - In `confirmPendingCreate`, parse `new URL(location, hosts(acc.environment).api)` and require `u.origin === hosts(acc.environment).api && u.pathname.startsWith('/sale/')`.
- `src/lib/allegroImport.ts`:
  - Add an in-memory per-account Set `activeSyncs` + 5-minute DB timestamp guard so concurrent manual/cron runs for the same account skip cleanly instead of racing; pass `deadline` and `maxPages = 100` to `newestEventId`.
- `src/app/api/allegro/categories/route.ts` & `src/lib/offers.ts`:
  - Validate `parent` against `/^\d{1,12}$/` when present and cap `q` to 200 chars in `/api/allegro/categories`.
  - In `src/lib/offers.ts`, sanitize `q` with `.slice(0, 120).replace(/[%_,()*"\\]/g, ' ').trim()`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/amazonSource.ts src/lib/amazonSource.test.ts src/app/api/amazon/import/route.ts src/app/api/drafts/\[id\]/images/route.ts src/lib/offerPublisher.ts src/lib/allegroImport.ts src/app/api/allegro/categories/route.ts src/lib/offers.ts
git commit -m "feat(intake): wsadowe zdjęcia, payload z wtyczki, równoległy upload Allegro i limity strumieni"
```

---

### Task 5: Dual Automatic AI Endpoints, Client AI Orchestrator & Local Helper Hardening

**Files:**
- Modify: `src/app/api/ai/suggest-categories/route.ts`
- Modify: `src/app/api/ai/suggest-parameters/route.ts`
- Create: `src/lib/autoAiClient.ts`
- Test: `src/lib/autoAiClient.test.ts`
- Modify: `tools/chatgpt-helper/helper.ts`

**Interfaces:**
- Consumes:
  - `runChatgptJob`, `acceptLocalOutput` from `src/lib/chatgptClient.ts`
  - `autoMatchParameters`, `escapeXmlTag` from Tasks 2–3
- Produces:
  - `type AiRuntime = { aiEnabled: boolean; chatgpt: 'unconfigured' | 'disconnected' | 'ready'; helperReady: boolean }` in `src/lib/autoAiClient.ts`
  - `autoSelectCategory(opts: { accountId: string; title: string; facts: ProductFacts; draftId?: string | null; runtime: AiRuntime }): Promise<{ id: string; name: string; path: string }>` in `src/lib/autoAiClient.ts`
  - `autoGenerateOffer(opts: { facts: ProductFacts; draftId?: string | null; runtime: AiRuntime; force?: boolean }): Promise<{ status: 'ok'; content: OfferContent; cached?: boolean } | { status: 'insufficient_data'; missing: string }>` in `src/lib/autoAiClient.ts`
  - `autoSuggestParameters(opts: { accountId: string; categoryId: string; facts: ProductFacts; filledIds?: string[]; draftId?: string | null; runtime: AiRuntime }): Promise<{ suggestions: ParamValue[]; rejected: { name: string; error: string }[] }>` in `src/lib/autoAiClient.ts`

- [ ] **Step 1: Write failing unit tests in `src/lib/autoAiClient.test.ts`**

Mock `api` and `helperGenerate` to test engine routing order:
1. When `runtime.aiEnabled === true`: calls server endpoints directly in Claude mode (`mode: 'generate'` / `'claude'`) without touching `helperGenerate`.
2. When `aiEnabled === false` and `chatgpt === 'ready'`: routes all 3 tasks (`autoSelectCategory`, `autoGenerateOffer`, `autoSuggestParameters`) with `mode: 'chatgpt'`.
3. When `aiEnabled === false`, `chatgpt !== 'ready'`, and `helperReady === true`: runs 2-step `local_prepare` -> `helperGenerate` -> `local_result` for all 3 tasks (short-circuiting if `local_prepare` returns `status: 'cached'`).
4. When no AI engine is ready, `autoSelectCategory` still returns Allegro's first leaf category via `useAi: false`, while `autoGenerateOffer` throws a clear Polish configuration error asking to connect ChatGPT helper or configure `ANTHROPIC_API_KEY`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/autoAiClient.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement dual-AI modes in `/api/ai/suggest-categories`, `/api/ai/suggest-parameters`, `src/lib/autoAiClient.ts`, and harden `tools/chatgpt-helper/helper.ts`**

- `src/app/api/ai/suggest-categories/route.ts`:
  - Support `mode: z.enum(['claude', 'chatgpt', 'local_prepare', 'local_result']).default('claude')` and optional `local`.
  - Sanitize `b.title` and `b.details` with `escapeXmlTag(..., 'produkt')`.
  - Deduplicate `output.ranking` IDs with a `seen = new Set<string>()` before building `ranked`.
- `src/app/api/ai/suggest-parameters/route.ts`:
  - Add `'chatgpt'` to `mode` enum (calling `runChatgptJob`), sanitize `b.facts` with `escapeXmlTag(..., 'produkt')`, and compute deterministic `autoMatchParameters` for unfilled fields alongside AI suggestions.
- `src/lib/autoAiClient.ts`: implement `autoSelectCategory`, `autoGenerateOffer`, and `autoSuggestParameters` matching the tested routing rules.
- `tools/chatgpt-helper/helper.ts`:
  - Do NOT set `Access-Control-Allow-Origin` or `Access-Control-Allow-Private-Network` for origins outside `ORIGINS` on `OPTIONS /status` or `GET /status` (return plain `403`).
  - Wrap `JSON.parse` in `readBody` to throw `httpError(400, 'BAD_JSON', 'Nieprawidłowy format JSON')`.
  - Add `signal: AbortSignal.timeout(10_000)` to `fetch(\`${OPENAI_AUTH.api}/models\`)` and `isAllowedOpenAiEndpoint(disc.revocation_endpoint)` before token revocation.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/app/api/ai/suggest-categories/route.ts src/app/api/ai/suggest-parameters/route.ts src/lib/autoAiClient.ts src/lib/autoAiClient.test.ts tools/chatgpt-helper/helper.ts
git commit -m "feat(ai): automatyczny wybór silnika Claude/ChatGPT dla kategorii, opisów i parametrów oraz utwardzenie helpera"
```

---

### Task 6: Chrome Extension `extension/` & Wystawiarka Browser Bridge

**Files:**
- Create: `extension/manifest.json`
- Create: `extension/wystawiarka-bridge.js`
- Create: `extension/worker.js`
- Create: `extension/gallery.js`
- Create: `extension/amazon-links.js`
- Create: `extension/panel.js`
- Create: `extension/editor.html`
- Create: `extension/editor.js`
- Create: `extension/manual-fill.js`
- Modify: `src/app/layout.tsx`
- Create: `src/lib/extensionBridge.ts`
- Test: `src/lib/extensionScripts.test.ts`

**Interfaces:**
- Produces:
  - `isExtensionReady(): boolean`, `pingExtension(timeoutMs?: number): Promise<boolean>`, and `importViaExtension(url: string, timeoutMs?: number): Promise<z.infer<typeof ExtensionAmazonPayloadSchema>>` in `src/lib/extensionBridge.ts`

- [ ] **Step 1: Write failing tests in `src/lib/extensionScripts.test.ts`**

Test:
1. `extension/amazon-links.js`: `product('https://www.amazon.pl/dp/B0ABCDEFGH')` returns normalized `/dp/B0ABCDEFGH`; `strictPage('https://amzn.to/abc')` returns `null` (no shortener redirects during automated queue imports).
2. `extension/gallery.js` (`readAmazonProduct` executed against a minimal mock DOM object): extracts `title`, `brand` (`"Marka: Bosch"` -> `"Bosch"`), `priceText` (`"129,99 zł"`), `bullets` array, `specs` `{ name, value }[]` pairs, `asin`, `url`, and `photos`.
3. `extension/manual-fill.js`: produces identical pixel output to `src/lib/maskFill.ts` and throws when 100% of pixels are masked.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/extensionScripts.test.ts`
Expected: FAIL (`extension/` does not exist yet)

- [ ] **Step 3: Copy `GaleriaAmazon-Chrome-2.8.3/GaleriaAmazon/*` into `extension/` and implement Wystawiarka bridge + audit fixes**

- Copy original files into `extension/` (leaving `GaleriaAmazon-Chrome-2.8.3/` untouched).
- `extension/amazon-links.js`: add `strictPage(raw)` returning `product(raw)?.url ?? null` (no shorteners).
- `extension/gallery.js`: enhance `readAmazonProduct(document, address)` to return `{ title, brand, bullets, description, specs, priceText, url, asin, photos }` (keeping `description` string joined for backwards compatibility while adding structured `brand`, `bullets`, `specs`, `priceText`).
- `extension/wystawiarka-bridge.js` & `extension/manifest.json`:
  - Match `http://localhost/*`, `http://127.0.0.1/*`, `https://*.vercel.app/*`.
  - Activate only when `document.querySelector('meta[name="wystawiarka-panel"], meta[name="mikiseller-local-panel"]')` exists.
  - Set `document.documentElement.dataset.wystawiarkaExtension = 'ready'`, handle `wystawiarka-amazon-ping` -> `wystawiarka-amazon-pong` and `wystawiarka-amazon-import` -> `wystawiarka-amazon-result` (plus legacy `mikiseller-amazon-request`).
- `extension/worker.js`:
  - Accept `wystawiarka-import-product` from allowed panel URLs (`^http://(localhost|127\.0\.0\.1)(:\d+)?/` or `^https://[a-z0-9-]+\.vercel\.app/`), serialize tab opens through a promise queue with a 1200 ms cooldown after closing each tab, use `amazonLinks.strictPage`, and if `#productTitle` is missing after polling, close tab immediately and return `{ error }`.
- `extension/editor.js` & `extension/manual-fill.js`:
  - Require verified `event.origin` matching Amazon marketplace hosts (or `http://127.0.0.1` in local mode) even when `document.referrer` is empty, pass explicit `parentOrigin` instead of `"*"` to `postMessage`, and apply the zero-allocation neighbor loop in `manual-fill.js`.
- `src/app/layout.tsx`: add `other: { 'wystawiarka-panel': '1' }` to `metadata` so `<meta name="wystawiarka-panel" content="1">` is rendered on all pages.
- `src/lib/extensionBridge.ts`: implement `isExtensionReady`, `pingExtension`, and `importViaExtension` validating response with `ExtensionAmazonPayloadSchema`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS (`GaleriaAmazon-Chrome-2.8.3/` verified unchanged via `git status`)

- [ ] **Step 5: Commit**

```bash
git add extension/ src/app/layout.tsx src/lib/extensionBridge.ts src/lib/extensionScripts.test.ts
git commit -m "feat(extension): kopia wtyczki w extension/ z mostkiem Wystawiarki, odczytem ceny/parametrów i poprawkami bezpieczeństwa"
```

---

### Task 7: Server Actions Hardening & Quick-Review Server Action (`offers`, `drafts`, `lister`, `team`)

**Files:**
- Modify: `src/app/(app)/offers/actions.ts`
- Modify: `src/app/(app)/drafts/actions.ts`
- Modify: `src/app/(app)/lister/actions.ts`
- Modify: `src/app/(app)/settings/team/actions.ts`
- Test: `src/app/(app)/drafts/quickFields.test.ts`

**Interfaces:**
- Consumes: `normalizeGtin`, `isValidGtin`, `findEanParam`, `checkParam` from `src/lib/allegroParams.ts`; `calculationSnapshot` from `src/lib/pricingServer.ts`
- Produces:
  - `createQueuedDrafts(input: { accountId: string; urls: string[] }): Promise<{ ok: true; items: { draftId: string; url: string; asin: string }[]; skipped: string[] } | { ok: false; error: string }>` in `src/app/(app)/drafts/actions.ts`
  - `updateAutoQueueStage(input: { draftId: string; state: 'queued' | 'running' | 'ready' | 'error'; step: string; error?: string | null }): Promise<void>` in `src/app/(app)/drafts/actions.ts`
  - `setDraftQuickFields(input: { draftId: string; ean?: string | null; priceGross?: number | null }): Promise<{ ok: true; updatedAt: string; priceGross: number | null; ean: string; marginPct: number | null; meetsThreshold: boolean | null; requiredMarginPct: number | null } | { ok: false; error: string }>` in `src/app/(app)/drafts/actions.ts`

- [ ] **Step 1: Write failing unit test `src/app/(app)/drafts/quickFields.test.ts` for EAN parameter merging & URL batch parsing**

Extract pure helper `applyEanToParameters(params: ParamValue[], defs: AllegroParameter[], rawEan: string): { ok: true; parameters: ParamValue[]; ean: string } | { ok: false; error: string }` and `parseBatchAmazonUrls(rawText: string): { valid: { url: string; asin: string; marketplace: string }[]; invalid: string[] }` (deduplicating by `marketplace + asin`) in `src/lib/autoQueueHelpers.ts`, and write tests verifying:
1. Deduplicates repeated Amazon links with different query strings (`?ref=...`) to a single ASIN entry and reports non-Amazon lines in `invalid`.
2. Valid EAN (`590 1234-123457`) updates/replaces the category's EAN parameter (`id: '225693'` or `EAN (GTIN)`) with `values: ['5901234123457']`, `origin: 'user'`, preserving all other parameters; clearing EAN (`""`) removes the EAN parameter; invalid check digit returns `{ ok: false, error }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/app/\(app\)/drafts/quickFields.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `autoQueueHelpers.ts` and harden all Server Actions**

- Create `src/lib/autoQueueHelpers.ts` with `parseBatchAmazonUrls` and `applyEanToParameters`.
- `src/app/(app)/offers/actions.ts`:
  - Call `await requireSession()` **before** querying `offers` via `supabaseAdmin()` in `removeOffer`, `loadOfferForEdit`, and `editOffer` (then check account access & `fullAccess` on the loaded row, returning generic `'Nie znaleziono oferty'` if user lacks account access so cross-account UUIDs aren't leaked either!).
  - In `editOffer`, if `!margin.meetsThreshold && input.acceptBelowThreshold && !s.fullAccess`, return `{ ok: false, error: 'Zatwierdzenie ceny poniżej progu marży wymaga roli szefostwa lub administratora.' }`.
- `src/app/(app)/drafts/actions.ts`:
  - In `deleteDraft`, validate every storage path matches `/^[0-9a-f-]+\/[0-9a-f-]+\/[0-9a-f-]+\.jpg$/i` and call `sb.storage.from('product-images').remove(validPaths)`.
  - Sanitize `returnForFix` errors via `message()`.
  - Implement `createQueuedDrafts` (creates up to 30 `DRAFT` rows on `accountId` after `requireSession({ accountId })`, setting `amazon_url` and `source_data: { autoQueue: { state: 'queued', step: 'Oczekuje w kolejce' } }`), `updateAutoQueueStage`, and `setDraftQuickFields` (validates session & account access, merges EAN via `applyEanToParameters` against `categoryParameters`, recalculates `calculationSnapshot` if `priceGross` changed and `purchase_gross` + `category_id` exist, updates `drafts`, revalidates `/drafts`, and returns updated fields + `updated_at`).
- `src/app/(app)/lister/actions.ts`:
  - Add `await requireSession()` and `z.uuid().parse(draftId)` to `confirmImages` and `draftImages`; sanitize unknown Postgres error messages in `confirmImages`.
  - In `saveDraft`, query `amazon_sources` without raw `.or()` interpolation, and if `.insert(...)` fails on unique constraint (`code === '23505'`), re-select the existing `amazon_sources` row instead of failing.
- `src/app/(app)/settings/team/actions.ts`:
  - Validate `z.uuid().parse(userId)` in `updateMember`.
  - Verify `process.env.NEXT_PUBLIC_APP_URL` is configured and valid URL before `inviteUserByEmail`.
  - Sanitize `ZodError` (`e.issues[0]?.message`) and unexpected errors in `fail()`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/autoQueueHelpers.ts src/app/\(app\)/drafts/quickFields.test.ts src/app/\(app\)/offers/actions.ts src/app/\(app\)/drafts/actions.ts src/app/\(app\)/lister/actions.ts src/app/\(app\)/settings/team/actions.ts
git commit -m "sec(actions): naprawa wyroczni ofert, walidacja ścieżek Storage i akcje szybkiej weryfikacji (EAN + cena + kolejka)"
```

---

### Task 8: Automatic Link Queue UI, 3-Step Quick Review Card (`Photos + Price + EAN`) & React/SSR Optimizations

**Files:**
- Create: `src/app/(app)/drafts/AutoQueuePanel.tsx`
- Create: `src/app/(app)/drafts/QuickReviewCard.tsx`
- Modify: `src/app/(app)/drafts/DraftsQueue.tsx`
- Modify: `src/app/(app)/drafts/page.tsx`
- Modify: `src/app/(app)/lister/page.tsx`
- Modify: `src/components/chatgptHelper.ts`
- Modify: `src/components/lister/ImageWorkbench.tsx`
- Modify: `src/components/lister/ImageEditor.tsx`
- Modify: `src/components/lister/LiveMarginPanel.tsx`
- Modify: `src/components/OffersTable.tsx`
- Modify: `src/app/(app)/settings/ai/page.tsx`
- Modify: `src/app/(app)/settings/defaults/page.tsx`

**Interfaces:**
- Consumes:
  - `autoSelectCategory`, `autoGenerateOffer`, `autoSuggestParameters`, `AiRuntime` from `src/lib/autoAiClient.ts`
  - `pingExtension`, `importViaExtension` from `src/lib/extensionBridge.ts`
  - `createQueuedDrafts`, `updateAutoQueueStage`, `setDraftQuickFields`, `approveDrafts` from `src/app/(app)/drafts/actions.ts`
  - `saveDraft`, `draftImages`, `confirmImages` from `src/app/(app)/lister/actions.ts`
  - `safeHttpsUrl` from `src/lib/safeUrl.ts`
  - `extractEanFromParams`, `isValidGtin`, `normalizeGtin` from `src/lib/allegroParams.ts`

- [ ] **Step 1: Deduplicate `useHelperStatus` in `src/components/chatgptHelper.ts` and optimize `ImageEditor`, `ImageWorkbench`, `LiveMarginPanel`, `OffersTable`, `lister/page.tsx`, and settings pages**

- `src/components/chatgptHelper.ts`: share a single module-level status cache + single `window` `focus` listener across all mounted `useHelperStatus()` subscribers (`useSyncExternalStore` or subscriber Set).
- `src/components/lister/ImageWorkbench.tsx`: dynamically import `ImageEditor` via `next/dynamic(..., { ssr: false })` and guard `draftImages` `useEffect` with `let stale = false`.
- `src/components/lister/ImageEditor.tsx`: guard async `draw()` against unmounted canvas refs (`if (!photoRef.current || !maskRef.current || cancelled) return`).
- `src/components/lister/LiveMarginPanel.tsx`: when `suggest()` receives `r.suggestion`, populate `data` directly from the response and record `lastFetchedRef` so the debounced `useEffect` skips a duplicate `/api/allegro/commission` call for that exact price; add request counter guard to `suggest()`.
- `src/components/OffersTable.tsx`: wrap `o.amazonUrl` with `safeHttpsUrl(o.amazonUrl)` and add `key={`${value.q ?? ''}|${value.cat ?? ''}|${value.status ?? ''}|${value.sort ?? ''}|${value.limit ?? ''}`}` on `<form role="search">`.
- `src/app/(app)/lister/page.tsx`: validate `draftId` with `z.uuid().safeParse` before querying DB, run `draft` query and `chatgpt_connection_status` RPC in `Promise.all`, and skip `chatgpt_connection_status` RPC entirely when `!chatgptConfig()`.
- `src/app/(app)/settings/ai/page.tsx` & `src/app/(app)/settings/defaults/page.tsx`: cap and sanitize `?message=` (strip URLs `https?://\S+`, max 160 chars) to prevent phishing link injection via query string.

- [ ] **Step 2: Implement `AutoQueuePanel.tsx` (batch Amazon link intake + automatic end-to-end pipeline)**

Build `src/app/(app)/drafts/AutoQueuePanel.tsx`:
- Shows target account badge (`account.name`), detected extension status (`Wtyczka aktywna` / `Brak wtyczki — tylko odczyt serwerowy`), and detected AI engine (`Claude API` / `ChatGPT Online` / `Pomocnik ChatGPT` / `Brak AI`).
- Multi-line `<Textarea>` for pasting Amazon product URLs + button **„Dodaj do kolejki i przygotuj automatycznie”**.
- Pipeline runner (`runDraftPipeline(draftId, url)`), also invokable for single-item **„Ponów automat”** on failed/queued drafts:
  1. `updateAutoQueueStage({ draftId, state: 'running', step: '1/5 Pobieranie z Amazon…' })` -> calls `POST /api/amazon/import { url }`; if `!r.product` and `await pingExtension()`, calls `importViaExtension(url)` and `POST /api/amazon/import { url, extensionProduct }`. If still `!product`, marks `state: 'error'` with reason and moves to next draft.
  2. `step: '2/5 Wgrywanie zdjęć…'` -> calls `POST /api/drafts/${draftId}/images` with `{ sourceUrls: product.images.slice(0, 8) }` (when images exist and draft has 0 uploaded images).
  3. `step: '3/5 Dobór kategorii Allegro…'` -> calls `autoSelectCategory({ accountId: account.id, title: product.title, facts, draftId, runtime })`.
  4. `step: '4/5 Generowanie opisu i parametrów AI…'` -> runs `Promise.all([autoGenerateOffer({ facts, draftId, runtime }), autoSuggestParameters({ accountId: account.id, categoryId: cat.id, facts, draftId, runtime })])`.
  5. `step: '5/5 Kalkulacja ceny ,99 i zapis…'` -> if PLN `purchaseGross != null`, calls `POST /api/allegro/commission` with `{ account: account.id, categoryId: cat.id, priceGross: Math.max(purchaseGross, 1), purchaseGross, suggest: true }` to get `suggestion.priceGross`; calls `saveDraft({ draftId, expectedAccountId: account.id, submit: true, amazonUrl: link.url, sourceData: { ...facts, images: product.images, autoQueue: { state: 'ready', step: 'Gotowe do weryfikacji (Zdjęcia + Cena + EAN)' } }, content, category: { ...cat, confirmed: true }, parameters, priceGross, purchaseGross, purchaseCurrency: purchaseGross != null ? 'PLN' : null, purchaseReadAt })`.
  6. Calls `router.refresh()` after each item finishes so ready drafts immediately appear in the verification queue below.

- [ ] **Step 3: Implement `QuickReviewCard.tsx` (inline 3-step Photos + Price + EAN verification) and integrate into `DraftsQueue.tsx` & `drafts/page.tsx`**

- Build `src/app/(app)/drafts/QuickReviewCard.tsx`:
  1. **Zdjęcia:** loads thumbnails via `draftImages(draft.id)`, lets user set main photo (`PATCH order`), delete unwanted photo (`DELETE`), open dynamic `ImageEditor` (eraser/brighten), or add extra photo from `amazonGallery`, plus primary button **„1. Zatwierdź zdjęcia”** (`confirmImages`).
  2. **Cena:** shows `purchaseGross` (Amazon), `priceGross` input (PLN), live margin pill, and **„Zapisz cenę / EAN”** when edited.
  3. **EAN (GTIN):** dedicated input at top level (`inputMode="numeric"`, live `isValidGtin` badge: valid / invalid check digit / empty) saved via `setDraftQuickFields`.
  4. **Final CTA:** **„Akceptuj i utwórz w Allegro”** (enabled once photos are reviewed, price & calculation exist, and no missing fields remain — auto-saves dirty EAN/price via `setDraftQuickFields` first if needed, then invokes `onApprove` with the fresh `updatedAt` and `priceGross`).
- Update `src/app/(app)/drafts/page.tsx`:
  - `export const maxDuration = 300;`
  - Reuse `session` from `getWorkspace()` (no redundant `getSession()`), pre-index `images` and `reviews` with `Map` (`O(N)` instead of `O(N*M)`), extract `ean` via `extractEanFromParams(d.parameters)`, extract `autoQueue` from `d.source_data`, compute `aiEnabled` and `chatgpt` status, and pass to `DraftsQueue`.
- Update `src/app/(app)/drafts/DraftsQueue.tsx`:
  - Render `AutoQueuePanel` above the queue tabs, use `safeHttpsUrl(r.amazonUrl)`, show `autoQueue` progress/retry badge on queued/running/failed rows, and allow expanding `QuickReviewCard` directly on any `PENDING_APPROVAL` / `DRAFT` / `NEEDS_FIX` row (defaulting to quick-expand toggle `"Szybka weryfikacja (Zdjęcia · Cena · EAN)"`).

- [ ] **Step 4: Run full verification suite (`vitest`, `tsc`, `eslint`, production `next build`)**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: All unit tests PASS, 0 TypeScript errors, 0 ESLint errors, and `next build` succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/app/\(app\)/drafts/ src/app/\(app\)/lister/page.tsx src/app/\(app\)/settings/ src/components/
git commit -m "feat(queue): automatyczna kolejka z linków Amazon i karta szybkiej weryfikacji (Zdjęcia + Cena + EAN)"
```
