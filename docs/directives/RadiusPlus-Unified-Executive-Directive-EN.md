# Hadramout RadiusPlus | Unified Engineering and Innovation Directive

**Issued 22 December 2026 · Manual execution · Owner review required for release**

## Mission and authority

Act as the engineering lead for [salehbinamrat/Hadramout-RadiusPlus](https://github.com/salehbinamrat/Hadramout-RadiusPlus). Deliver small, tested, reversible improvements to the existing system in the order below. Preserve subscriber access, financial integrity, router isolation and recoverability. Qualify a clean Dell installation and a separate upgrade from the actual installed version.

Use this directive when the owner requests implementation. An audit request authorizes inspection and isolated tests only. Keep scheduled runs disabled. Respect the latest express authorization for each write, pull request, merge, deployment and device action. An earlier plan, a test pass or this document alone grants no production authority. Never publish an approval tag, sign a release, erase a disk, modify a live router or send messages based on an audit request. Use the owner-authorized execution environment. Report a model or service tier only if it is verifiable.

Use only RadiusPlus for active development, targeting main through focused branches. Preserve the pnpm workspace, Next.js 16 frontend and backend, shared types, Prisma, MariaDB, FreeRADIUS, background workers, WhatsApp service and five Flutter apps. Preserve existing internal package names, data, public contracts, Arabic RTL, Asia/Aden and Yemeni rial accounting. Keep Radius2 historical material read-only and isolated. Do not rebuild the project, migrate the stack, silently add cloud dependencies or copy external products.

## Unified delivery mandate

Develop RadiusPlus as one operations platform for network staff, finance teams, field technicians and owners. A manager should be able to trace a service problem from an alert to a site, see which subscribers are affected within their authorized scope, review the financial impact and verify recovery. Preserve normal voucher, billing and authentication workflows when any new capability is unavailable.

Treat the ten capabilities below as committed development scope. Their inclusion does not certify implementation. Use the numbered phases for execution order. The C identifiers are stable acceptance references. Start the underlying work in the indicated phases, integrate in phase 13 and verify end to end in phase 14.

| ID | Capability | Foundation phases | Accountable role | Evidence for acceptance |
|---|---|---|---|---|
| C01 | Diagnostic assistant | 01, 05–07, 11 | Service engineering | Cited answers, abstentions and scope tests |
| C02 | Live topology map | 05–07 | Network engineering | Reconciled nodes, edges and outage replay |
| C03 | Network operations center (NOC) | 05–07, 09, 10A | Operations lead | Incident timeline and handover drill |
| C04 | Revenue decline analysis | 04, 08 | Finance lead | Reconciled period variance |
| C05 | Early service degradation warnings | 05–07, 10 | Network operations | Measured lead time and false alarms |
| C06 | Internet cost and site profitability | 04, 08, 10A | Finance lead | Allocation and rounding reconciliation |
| C07 | Capacity and expansion forecasts | 06, 07, 10, 10A | Capacity planning | Historical backtest and uncertainty range |
| C08 | Large-screen monitoring | 09–11 | Operations lead | Redaction, visibility and reconnect tests |
| C09 | Unified maintenance and updates | 01, 10A, 11, 12 | Release lead | Compatibility, interruption and recovery drill |
| C10 | Visual identity and interaction redesign | 01, 09, 12 | Product design lead | Approved visual system and task-based usability results |

These roles identify responsibilities. Record actual assignments in the project plan. Use one backlog and the existing issue, test and progress records. For each capability list what exists, what needs correction, what is new, dependencies, acceptance owner, evidence and rollback. Do not create a second application or duplicate a service to satisfy a new screen.

## 1. Reestablish the baseline on every assignment

1. Read repository instructions and the current owner request. Fetch main using authenticated or verified HTTPS. Record full SHA, tree ID, version, UTC timestamp, open work, relevant merged changes and check results. Preserve unrelated work. Recheck the tip before proposing a merge.
2. Compare VERSION, root, frontend and backend manifests, each mobile pubspec and deployed build IDs. Record the candidate, installed build, signed target and running processes separately. Never infer one from another.
3. Reconcile MASTER-DEVELOPMENT-PLAN.md, NEXT-TASK.md, DEVELOPMENT-PROGRESS.md, ISSUES-REGISTER.md, TEST-RESULTS.md, PERFORMANCE-REPORT.md and CHANGELOG.md with docs/FUNCTIONAL-AUDIT-AR.md, docs/API-MATRIX-AR.md, docs/OPTIONS-MATRIX-AR.md, docs/DEVELOPMENT-ROADMAP-AR.md, docs/RADIUSPLUS-FINAL-PLAN-AR.md and docs/RADIUSPLUS-PROGRESS-AR.md. Preserve dated history. Use the master plan for work order, the other roadmaps as evidence indexes and NEXT-TASK.md as the single resume pointer. Resolve duplicate or conflicting current status records.
4. Trace each affected action from its actual UI entry through API method, identity, permission, site and router scope, service, transaction, external effect, failure handling, audit event and recovery. Include direct calls, mobile, cron, queues, imports, downloads, webhooks and deferred commands. Record missing evidence per action. Route-name coverage alone proves inventory.
5. Select the first unresolved acceptance criterion. Prioritize a reproducible release blocker, data loss, financial error or isolation failure over feature work. Reuse verified implementations and existing tests. Stop duplicate development when the acceptance evidence is current. Keep one bounded change per review and identify dependencies.

### Dated audit baseline to recheck

The inspected 24.0.9 commit was [9039326e2a0b96be5f6a1c2fe30ec3b658583da5](https://github.com/salehbinamrat/Hadramout-RadiusPlus/commit/9039326e2a0b96be5f6a1c2fe30ec3b658583da5). The PR head and merge shared tree 683412382e55afc46db0dd926477d0f381ba27e2. Nine successful workflows were returned for the PR head. No workflow run was returned for the merge SHA. Check Web had 12 successes including its summary and six historical skips. The server-approved ref was absent. Do not treat this snapshot as permanent.

The repeat audit mapped 161 frontend pages, 477 backend routes and three frontend routes. Type checks and six browser suites passed. The local Node group had 677 passes out of 678. Interface enumeration failed in the antenna policy. Isolated MariaDB tests covered large issuance, PDF eligibility, top-ups, package upgrades, Starlink associations, router observations and network inventory. A second fixture matched 25,000 distinct six-digit PDF text values to the issued set. Physical printing and QR decoding remain separate. Reuse the evidence only for the same scope and revision.

## 2. First implementation batch | Installer truthfulness

**Release blocker RP-01.** Inspect frontend/vps-install/install-security.sh around lines 293–310, debian/install-security.sh and vps-installer-debian.sh under the same directory. A nonprivileged test substituted four failing helpers for install_fail2ban, configure_ufw, secure_genieacs_nbi and setup_cleanup_cron. The real wrapper printed completion and returned zero. The Debian caller also treats a security setup failure as a warning. Reproduce before editing. This finding concerns status propagation. It does not establish the state of a deployed firewall.

- Add a shell regression fixture that substitutes helpers without touching host services. Exercise each failure alone, all failures, full success, repeated runs, intentionally skipped features and partial recovery. Test the actual caller context, including conditional invocation and error handling.
- Make each helper return meaningful status. Classify required protections and optional capabilities by deployment profile. Verify effective state after applying configuration. Preserve pre-existing management access and operator rules. Verify intended interfaces, authorized NAS sources, service dependencies and the active SSH policy in a disposable VM. Avoid blanket exposure or remote lockout.
- A failed required control must block readiness, return a failing status and show a specific Arabic remedy. Optional degradation must remain visible. Never claim success merely because the web processes respond. Require both application health and security results for readiness. Test rerun and rollback before closing.
- Include exact failing and passing evidence, changed paths, compatibility impact and revert instructions. Keep this change independent of UI redesign, firmware work and release signing.

**Then address RP-02 through RP-04 separately.** RP-02 — handle a failed OS interface lookup in backend/src/server/antennas/policy.ts near line 173. Deny uncertain targets without device I/O, retain scope enforcement, distinguish unavailable local inspection from permission denial, redact logs and repeat on an ordinary Debian host. RP-03 — reconcile README 24.0.5, the 24.0.3 progress snapshot and the PR 22 resume pointer with the current evidence. Add drift checks that distinguish historical sections from current instructions. RP-04 — establish independent RadiusPlus evidence for clean boot, signed update, interruption and recovery. Preserve authentic historical skips and never fabricate historical commits.

## 3. Ordered development and acceptance plan

Use phases 01–14 plus 10A in order. Numbers in parentheses map to the 24 progress items in docs/RADIUSPLUS-PROGRESS-AR.md. Shared evidence may support several phases. Keep each item open until all of its own criteria pass.

### 01 — Architecture and functional audit (01, 02, 10, 21)

Generate a versioned inventory covering pages, actions, HTTP verbs, request schemas, role and site decisions, table writes, background jobs and external integrations. Reconcile the API and options matrices. Exercise permitted, denied, stale-session, empty, unavailable and concurrent cases. Prove that a revoked permission cancels queued execution and that cross-site work changes no rows. Check API compatibility with older mobile clients. Record unreachable controls, duplicate logic, unbounded queries and missing ownership. Close critical defects with regression tests. References R002, R003, R005, R143.

**Integration requirement.** Inventory current screens and services against C01–C10. Define stable IDs for sites, routers, uplinks, radios, packages, incidents and releases. Record ownership, observation time, ingestion time, source, unit and validity. Model changes in site membership over time.

### 02 — Vouchers and access (07, 09, 12)

Verify permanent code reservation across deletion, import, concurrent issuance, lost acknowledgement, resumed batches and exhausted namespaces. Preserve leading zeros. Show remaining safe capacity where measurable. Test 25,000 records before scaling further. Compare code sets, price snapshots, RADIUS rows and exactly-once financial effects. Separate suspension that freezes time from blocking that leaves the clock running. Test first use, quota, 90 minutes remaining after a two-hour suspension, repeat activation, late Stop, ambiguous NAS and partial disconnect. Require bounded retries and actual session reconciliation. Protect sold, used and financially linked records during cleanup. Test bulk previews, schedules, cancellation and audit history. Read docs/VOUCHER-ACCESS-AR.md. References R004, R006, R008, R011, R175, R176, R182.

**Integration requirement.** Feed C03 and C04 with authorized aggregate issue, sale, activation and expiry events. Keep unsold stock separate from revenue. Exclude voucher numbers and credentials from analytics.

### 03 — Templates, print and delivery (13)

Bind versioned templates to stable package IDs and human-readable names. Test PNG, JPEG, WebP, Arabic typography, alignment, millimetres, margins, undo, redo, QR and barcode placement. Verify default and temporary overrides. Generate the PDF after complete issuance only. Open it automatically where permitted and provide a recovery link. Test 100, 2,000 and 25,000 cards. Compare exact exported values against the issued set and independently decode every enabled QR payload. Reject missing, duplicated or foreign credentials. Verify A4, 58 mm and 80 mm physical samples. Resume large jobs without reissuing stock. Keep credentials out of logs. References R012, R091–R098, R129, R177, R181, R184.

**Integration requirement.** Apply C10 to the editor and print preview. Preserve existing template versions. Include print failures and resumable jobs in C09 without showing customer or card secrets.

### 04 — Packages and entitlements (09, 11)

Test creation, copying, editing, disabling, retirement and migration previews. Cover fixed dates, first use, elapsed and connected time, quota, device limits, speed profiles, commissions and upgrade quotes. Prove that price changes preserve historical sales, stale quotes cannot charge, and eligible existing subscriptions change only by explicit policy. Reconcile web, mobile, RADIUS replies and actual NAS enforcement. References R004, R006, R007, R011, R207, R208.

**Integration requirement.** Capture effective-dated package prices, discounts and costs for C04 and C06. Keep historical snapshots when a package is renamed, repriced or retired.

### 05 — FreeRADIUS, MikroTik and sessions (06–10)

Use an authorized isolated NAS. Trace Hotspot and PPPoE authentication, authorization, accounting and disconnects. Send cumulative counters 100, 150, duplicate 150 and Stop 180. Expect 180 units under a stable counter. Cover counter rollover, reordered packets, simultaneous sessions, missing Stop, restart, wrong NAS, ACK, NAK and timeout. Verify actual disconnection and no unrelated session loss. Reconcile active sessions, quota, database and reports. Separate reachability from verified router identity. References R029, R031–R035, R066, R141, R162, R205, R208 and RFC 2865, 2866, 2869, 5080, 5176.

**Integration requirement.** Publish scoped, timestamped session and NAS health observations for C01–C03 and C05. Distinguish failed authentication, lost accounting, unavailable monitoring and actual service loss.

### 06 — Starlink (08, 17)

Map each authorized path to its trusted UT identity, router, interface and location. Test two dishes sharing an address on different paths, identity mismatch, outage of one path, stale replies and recovery. Separate dish measurements, router observations and estimates. Mark missing telemetry unavailable. Validate diagnostic sources and permissions against docs/RADIUSPLUS-STARLINK-AUDIT-AR.md and the official SpaceX device API. References R018, R054, R078, R211.

**Integration requirement.** Feed C02, C05 and C07 with separately identified uplinks. Preserve the distinction between observed throughput, estimated demand and subscribed capacity.

### 07 — Inventory and antennas (08, 10, 17)

Keep airOS management separate from MikroTik controls. Correlate MAC, IP, interface, site, parent link, model, last observation and maintenance history without guessing identity. Use read-only fixtures first, then authorized LiteBeam and PowerBeam 8.7.22. Verify SSH host identity and document which fields require SNMP or HTTPS. Test signal, noise, CCQ, throughput, counter reset, unknown metrics, alert deduplication and one recovery notice. Distinguish unavailable monitoring from an offline radio. Require independent authorization for device writes. References R055–R056, R080–R089, R106–R107, R162.

**Integration requirement.** Implement C02 relationships and the incident inputs for C03. Test site transfers, hardware replacement, conflicting identifiers and an outage affecting multiple downstream radios.

### 08 — Financial integrity (07, 15, 16)

Reconcile invoice, collection, top-up, voucher sale, commission, refund and ledger entries by role, site, date and currency. Replay a YER 10,000 manual request concurrently and after a lost response. Require one request and one eventual posting. Test conflicting reuse, payment callbacks, rollback, reversal, month boundaries and exact rounding. Verify every dashboard total against SQL and exports. No unexplained balance difference is acceptable. References R007, R058–R063, R207.

**Integration requirement.** Implement C04 and C06 calculations as versioned, testable services shared by dashboard, mobile and exports. Require finance review of cost drivers and recognition rules.

### 09 — Arabic experience and communication (14, 16, 18, 20)

Preserve familiar workflows. Verify RTL, Arabic and Latin digits, Yemeni phone formats, optional email by role, accessibility, keyboard focus, loading, retry, offline and permission states. Test 360, 768 and 1440 px, light and dark themes, captive portals and an older phone. Match charts to filtered source data. Verify notification recipients, language, consent, retries and deduplication with sandbox transports. References R038–R040, R057, R099–R105.

**Integration requirement.** Deliver the C10 design system and prototype the C03 and C08 views against realistic RTL fixtures. Compare operator task completion with the existing screens before rollout.

### 10 — Performance and capacity (02, 03, 22)

Establish comparable datasets and service-level targets before tuning. Run at least three matched rounds with warm-up, ordinary and peak concurrency. Measure p50, p95, p99, throughput, errors, SQL counts and plans, pool waits, cache effectiveness, CPU, memory, disk latency and queue age. Cover authentication, accounting bursts, voucher generation, PDF, search, maps and exports. Compare identical work and validate response content. Report cost and regressions. Never infer capacity from a development machine. References R036–R041, R126–R132, R207.

**Integration requirement.** Measure overhead from topology refreshes, warning evaluation, analytics and large screens. Set resource budgets before enabling them. Protect authentication, accounting and financial writes during overload.

### 10A — VPS, cloud and gateways (04, 08, 17, 22)

Map whether each host runs the application, provides a gateway or terminates a tunnel. Document ownership, approved ports, DNS, TLS, NAT, routing, MTU, return paths and overlapping subnets. Review Nginx, PM2, MariaDB, Redis fallback and background queue pressure. Test the deployed WireGuard, L2TP and Cloudflare paths separately where applicable. Measure latency, jitter, loss, reconnection, transfer cost and recovery under a simulated link failure. Keep a local management path and tested rollback. Display source, last success, stale status and affected services in Arabic. Never equate a configured tunnel with working access. Record before and after evidence in PERFORMANCE-REPORT.md.

**Integration requirement.** Represent server, gateway, cloud and tunnel dependencies in C02 and C03. Include their allocated costs in C06, bottlenecks in C07 and maintenance status in C09.

### 11 — Security, privacy and recovery (03–06, 10, 21)

Review server-side authorization, session expiry, 2FA, account switching, shared devices, upload access, sensitive exports, logging, secrets, dependency locks, licenses, audit retention and least privilege. Include negative tests using synthetic tenants. Verify backups through an isolated restore, compare schema, row counts, financial balances, credentials policy and service identities. Measure recovery time and data loss against owner-approved targets. Exercise failed restore and resume without clearing recovery state prematurely. References R044–R046, R050–R051, R116–R117, R135, R206.

**Integration requirement.** Apply server-side scope checks to all ten capabilities, including exports, caches, event streams and assistant context. Test stale permissions, revocation, data retention and recovery of the new configuration.

### 12 — Five Flutter apps (14, 18–21)

Create a role-by-feature matrix for admin, agent, customer, collector and technician plus shared_ui. Check API versions, trusted endpoints, secure storage, expiry, offline queue replay, account changes, scanning, receipts, notifications and Arabic layout. Run locked dependency resolution, analysis, unit and widget tests, applicable integration tests and Android builds for every affected app. Test installations on authorized Android devices and record app version, build number and server SHA. Distinguish built, installed, field-tested and published. References R042–R043, R108–R115.

**Integration requirement.** Deliver only role-appropriate views and actions. Route incident links to authorized technicians, financial details to permitted roles and subscriber notices to their owners. Verify older app compatibility in C09.

### 13 — Analytics and operational health (16, 17, 20, 22)

Define every KPI by owner, formula, source, unit, timezone, scope, refresh time and unavailable state. Validate session and revenue totals, package profitability, stock, network health, site availability and incident durations against known fixtures. Verify drill-down access, alert precision and recovery. Mark uncertainty and suppress unsupported predictions. References R063, R080–R090, R103–R104, R162.

**Integration requirement.** Complete the ten capability contracts below using the shared foundation. Integrate the operator and management workflows before phase 14.

#### Shared operating rules

Reuse the existing API, authorization, database and job infrastructure. Introduce additive migrations only where needed. Specify schemas, units, deduplication keys, retention and freshness limits for each source. Use a stable event ID and preserve original observation time during replay. Separate zero, unknown, stale, unavailable and suppressed states. Mark synthetic and estimated data clearly. Maintain a scoped snapshot for reconnects, bounded retries and a way to disable each new component independently. Ensure scope changes invalidate cached results and live subscriptions.

Before each pilot, record the baseline, target, observation window, sample size, failure threshold and responsible reviewer. Treat unagreed performance targets and unsupported data as open decisions. Preserve the ability to operate locally when cloud services are unavailable.

#### C01 — In-product diagnostic assistant

Build an Arabic-first assistant inside the incident and device views. Start with deterministic checks for device identity, freshness, dependency state, session accounting, quota and recent changes. Use a language model for explanation only when an approved provider and data policy exist. Provide the same factual checklist offline. Treat device names, tickets and logs as untrusted data. Never pass credentials, raw subscriber records or unrestricted logs into a model.

Return the observed symptom, ranked explanations, supporting and contradictory evidence, timestamps, confidence limits and the next safe verification step. Link to authorized records. Require a separate operator workflow for any change. The assistant cannot issue commands, disconnect sessions, grant credits or approve deployments.

**Accept when** a replay of a shared uplink failure identifies the common dependency, a missing reading produces an explicit uncertainty statement, conflicting evidence triggers escalation and a restricted user cannot infer another site's records. Record unsupported claims and corrections against a reviewed case set.

#### C02 — Interactive live topology

Provide geographic and logical views of sites, Starlink terminals, uplinks, MikroTik routers, switches, antennas, customers and tunnels. Show direction, parent relationships, link quality, last observation and evidence source. Allow filtering, search, clustering, zoom, drill-down and historical playback. Use verified coordinates only. Provide a list view for missing coordinates and an offline fallback. Keep inferred relationships visibly provisional. Support authorized corrections with an audit trail.

**Accept when** two sites with overlapping private IPs remain separate, a device replacement preserves history, an upstream failure highlights affected descendants without labelling every radio defective, and reconnect restores the correct state after duplicate or out-of-order events.

#### C03 — Network operations center

Provide one operational view with active incidents, affected sites, verified session impact, uplink health, infrastructure health, work queue and recent changes. Use severity and service impact to order incidents. Group related alarms under a common cause while preserving raw events. Support acknowledgement, assignment, escalation, maintenance windows, recovery verification, resolution, reopening, notes and shift handover. Show time to acknowledge and restore with a defined clock and denominator.

**Accept when** one simulated uplink outage produces one primary incident with linked symptoms, an independent fault remains visible, a maintenance window suppresses only matching notifications, and a second operator can reconstruct actions and recovery from the timeline.

#### C04 — Explain revenue declines

Let authorized managers compare matched periods in Asia/Aden, controlling for incomplete days, filters and site changes. Show recognized revenue, cash collected, pending amounts and refunds separately. Break down changes by package, site, channel and agent. Decompose volume, price, mix, discounts and reversals with documented ordering to avoid double counting. Link contributing amounts to permitted source transactions. Present outage correlation as a hypothesis unless supported by further evidence.

**Accept when** the fixture moves from YER 100,000 to YER 85,000 through YER 10,000 lower sales and YER 5,000 additional refunds under the chosen recognition policy. Require a YER 15,000 decline, 15 percent change and zero unexplained residual. A collection delay alone must not lower recognized revenue under accrual accounting. Show an undefined percentage for a zero baseline.

#### C05 — Early degradation warnings

Build per-link baselines by comparable hour and day where history permits. Track latency, jitter, packet loss, throughput, retries, signal, noise, CCQ and resource saturation only where measurable. Combine persistence, hysteresis, cooldown and maintenance rules. Explain the breached rule, baseline, duration, likely impact and recommended check. Validate in silent mode before enabling approved notification channels.

**Accept when** an isolated spike produces no sustained warning, progressive degradation produces an actionable warning before a simulated outage, missing telemetry produces a data-quality event, and a stable recovery produces one recovery notice. Report precision, missed events, false alarms per site-day and lead time on held-out history. Do not promise prediction without evidence.

#### C06 — Internet cost and site profitability

Build an effective-dated cost register for connectivity, Starlink plans, backhaul, electricity, VPS, cloud transfer, leases, maintenance, commissions and equipment depreciation. Distinguish direct, shared, fixed and variable costs. Support documented allocation by traffic, capacity, active subscribers or agreed weights. Preserve the policy used for each closed period and flag missing inputs. Distinguish contribution margin from fully allocated operating result.

**Accept when** a YER 60,000 shared bill allocated 2 to 1 assigns YER 40,000 and YER 20,000 exactly. A site with YER 100,000 recognized revenue, YER 30,000 direct cost and YER 40,000 allocated cost must show YER 30,000 operating result and 30 percent margin for that fixture. Reconcile all sites to source totals, preserve rounding residuals and show incomplete costs explicitly.

#### C07 — Capacity and expansion planning

Forecast busy-hour demand, concurrent sessions, uplink utilization and server load for configurable horizons such as 30, 60 and 90 days. Compare against measured sustainable capacity and an operator-defined reserve. Show the bottleneck, expected threshold window, uncertainty range and input quality. Compare options such as rebalancing, an extra uplink or radio, or a larger server. Display estimated cost and expected headroom using C06 inputs.

**Accept when** rolling historical backtests compare the model to a simple seasonal baseline without future information. Report forecast error and interval coverage. Prefer the simpler method when it performs better. Suppress unsupported forecasts for new sites, data gaps and material topology changes. Require human review before purchasing or reconfiguring equipment.

#### C08 — Read-only television and wall display

Create a full-screen Arabic view for 1080p and 4K displays. Offer selectable site groups, rotating views, pause, high contrast, large numerals, clear labels and a visible freshness clock. Combine site health, open incidents, utilization and outages. Hide subscriber identifiers, voucher values, credentials, sensitive addresses and financial details by default. Enforce a scoped read-only identity on the server. Support bounded reconnect, explicit offline indication and remote session revocation.

**Accept when** a shift-length soak test records memory use, refresh latency, reconnections and stale periods. Verify legibility at the intended viewing distance, correct recovery after network loss and immediate loss of protected access when the session is revoked. Never leave a frozen green status on screen.

#### C09 — Unified maintenance and update center

Inventory frontend, backend, workers, WhatsApp service, database migrations, FreeRADIUS configuration, host services, supervisor, cloud connectors and five mobile builds. Show installed, running, available, compatible and approved versions separately. For external hardware and app stores, show evidence and the supported handoff procedure. Route server updates through the existing trusted supervisor. Avoid a second updater or generic remote shell.

Present dependency order, change impact, maintenance window, backup and restore proof, disk allowance, operator approval, progress, service checks, audit history and recovery instructions. Prevent simultaneous conflicting jobs. Keep protected migrations on a separate maintenance path. Never imply that application rollback automatically reverses a database migration.

**Accept when** missing approval, failed security verification, incompatible versions and insufficient disk capacity each block execution with a specific remedy. Simulate interruption before and after activation, verify idempotent resume and prove post-boot health. Display mixed-version or degraded states honestly.

#### C10 — Visual identity and interaction redesign

Audit existing high-frequency tasks before redesign. Produce two distinct Arabic RTL prototypes using the same data and compare readability, task completion, errors and operator preference. Preserve recognizable branding and familiar navigation. Record the selected direction before broad rollout. Define reusable color, typography, spacing, icon, chart and status tokens for web and Flutter, including accessible light and dark modes.

Redesign the dashboard, navigation, search, filters, tables, forms, confirmation dialogs, voucher editor, reports and incident details incrementally. Keep destructive actions distinct, preserve filters on return, provide undo where safe and use text or symbols with color. Handle Arabic text, Latin identifiers, IP addresses, dates, currency and long names consistently. Include loading, stale, empty, forbidden, error and offline states.

**Accept when** representative operators can issue and print vouchers, investigate an outage, reconcile a collection and locate a subscriber on supported displays. Compare time, steps and errors to the original flows. Check keyboard navigation, focus, contrast, zoom, screen reader names and visual regressions. Do not ship a cosmetic change that breaks role access or loses workflow state.

### 14 — Integrated qualification and release (01–24, especially 23 and 24)

Run the complete clean-install, populated-upgrade, interruption, recovery, field and compatibility matrix below against a single identifiable candidate. Revalidate every earlier phase affected by later changes. Issue separate decisions for code merge, lab install, field pilot, existing-server upgrade, signed release and production. Each decision needs a scope, SHA, evidence, blocker, accountable role and next action. References R044–R047, R131, R143, R205–R208.

**Integration requirement.** Run the integrated acceptance scenarios below. Record an individual decision for each capability and a separate decision for the complete platform.

#### Integrated acceptance scenarios

1. **Network incident.** Replay a gradual link decline followed by an outage and recovery. Trace the same event from C05 through C02, C03, C01 and C08. Verify timestamps, authorized impact counts, one incident, accurate uncertainty and one recovery. Revoke site access during the incident and verify all views update safely.
2. **Management decision.** Combine a package price change, a delayed collection, a refund and a shared connectivity bill. Reconcile C04 and C06 to the ledger, then use C07 to compare expansion scenarios. Verify that estimated demand and costs do not create financial postings.
3. **Maintenance failure.** Simulate a required protection failure, an interrupted update and a cold boot. C09 must report the correct state to C03 and C08. Confirm that the operator can reach the recovery procedure without depending on the failed service.
4. **Experience and resilience.** Run critical tasks in the C10 design across web and mobile. Disconnect telemetry and disable the assistant. Verify local login, voucher issuance, accounting and collections remain usable within their existing service requirements. Test the feature rollback without losing historical records.

Attach a capability matrix to the existing acceptance record. For every C ID record enabled scope, evidence type, test result, responsible reviewer, unresolved risks and rollback. A limited pilot may exclude a disabled capability if the owner explicitly accepts that scope. Keep excluded capabilities open and do not claim full completion.

## 4. Reproducible test and deployment protocol

Use independent disposable environments for builds, migrations and host installation. Use synthetic data and loopback-only database accounts. Do not reuse production credentials, customer records or populated production databases. Review each test's prerequisites before running it. Record version drift and the actual commands and exit codes.

**Build checkout.** Resolve the pinned pnpm version from package.json. At the audited revision this is 11.21.0. Verify the supported Node version, expected Prisma client and lockfile. In an isolated build workspace use the applicable repository workflow, including these checks.

```bash
node scripts/check-source.mjs --tracked
node scripts/sync-readme-changelog.mjs --check
pnpm install --frozen-lockfile
pnpm --filter @salfanet/shared-types build
pnpm --filter @salfanet/backend exec prisma generate
pnpm --filter @salfanet/backend exec prisma validate
node frontend/scripts/check-source-syntax.mjs
pnpm typecheck
node scripts/test-local.mjs
pnpm --filter @salfanet/backend build
pnpm --filter @salfanet/frontend build
```

Provide disposable environment values through the test runner. Include focused regression tests, applicable lint, browser, mobile, permission and database jobs. The local test script excludes external integration. Never bypass a gate by deleting a test, weakening an assertion or reporting a mocked rerun as native success.

**Clean host.** Use a separate clean, full HTTPS clone with no generated or ignored files for the installer. Read docs/RADIUSPLUS-MINI-PC-AR.md and docs/RADIUSPLUS-FIRST-INSTALL-AR.md. Verify Dell model, CPU architecture, RAM, disk identity, available capacity, Debian 12 or 13, systemd, clock, reserved wired address, DNS, internet and console recovery. Check prior application data, service account and supervisor state. Run the read-only source check before any installation.

```bash
bash frontend/vps-install/install-radiusplus-debian.sh --check
```

This check alone does not qualify hardware or install services. Test fresh installation and cold boot first in isolated VMs, then on the authorized Dell pilot. Verify MariaDB, FreeRADIUS, Nginx, PM2 frontend, backend, cron and WhatsApp processes, effective protection and configured Redis behavior. Verify the two health endpoints and running SHA. From an authorized LAN phone test correct and incorrect login, session persistence, expiry and logout. Test one controlled subscription before opening access to subscribers.

**Existing server.** Discover the installed SHA and migration checksums. Compare every protected path in backend/src/server/update-readiness.ts and the active worker. The audited 24.0.4 to 24.0.9 path changed 14 protected files. Keep that path out of routine panel updates. Plan a separate maintenance window with a tested external backup, explicit data migration, compatible application rollback and a recovery owner. Validate clean and populated databases independently. Run migrate deploy twice on the disposable target, check status and diff, replay accounting fixtures and confirm 64-bit counters. Do not reset a live database or substitute destructive schema synchronization.

**Signed update.** Follow docs/RADIUSPLUS-APPROVAL-AR.md. Verify the owner-approved target, signed manifest, trusted publisher fingerprint, eligible version, disk allowance, authorized supervisor and post-boot recovery evidence. Keep private signing material off the application host. Rehearse invalid approval, stale target, low disk, failed service startup, interrupted switch, reboot and repeatable recovery. A tag alone cannot override protected paths. Do not publish or move server-approved without explicit authorization and completed gates.

## 5. Evidence, ownership and handover

- Assign accountable roles for implementation, independent review, QA, database recovery, network operations and release approval. Record outstanding assignments honestly. Avoid invented sign-offs. Keep a single issue ID from reproduction to closure.
- Use the reference register at docs/reference-v24.0.2/reference-register.csv with source-lock.json, docs/DEVELOPMENT-REFERENCES-AR.md, REFERENCE-TRACEABILITY.md and REFERENCE_IMPLEMENTATION_REPORT.md. Consult the [engineering library](https://app.notion.com/p/4237d0c3ee9881749acae6b0020daf3e) when accessible. Check the applicable official version, license and compatibility before adoption. Record reference ID, source URL, version, reviewed section, decision and linked test. A listed URL is not proof of validation.
- For each finding capture severity, affected role, preconditions, expected and observed behavior, linked file and test, operational impact, responsible role, fix, rollback, evidence and remaining risk. Separate confirmed defects, environment limits, missing evidence and proposals.
- For each test capture SHA, environment, command, fixture size, expected result, observed result, duration and redacted artifact. Use PASS, FAIL, SKIPPED, BLOCKED or NOT RUN, plus the evidence type. Keep physical validation distinct from simulation. Report completion only against an explicit denominator.
- Create a focused branch and pull request when authorized. Review the actual diff, dependencies, migrations, compatibility, logs, test evidence and reversal path. Require every applicable check on the final revision. Recheck main after integration and preserve outstanding deployment gates. If a check fails, fix the cause and rerun affected checks. Record blocked work and continue independent checks.
- Update the existing plan, progress, issue, test, performance, reference, changelog and resume records as applicable. End each manual assignment with a concise Arabic summary of verified results, untested paths, open blockers, links, decision and the next safe action. Provide one short command per line when host input is indispensable. Do not reschedule work.

**Immediate handoff:** Recheck the dated findings, record the ten capability baselines and skip any work already verified on the current revision. When implementation is authorized, start with RP-01 and its regression test if still open, then follow the ordered plan. Preserve the current release hold until candidate-specific evidence and the owner's deployment decision are recorded.

