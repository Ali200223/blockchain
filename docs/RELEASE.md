# Release scope and security checklist

CryptoWeb is a university trading simulation for local study. Use fictional identities and simulated balances. Keep services on loopback. Do not use it to hold funds, process real identity documents or make investment decisions.

## What this repository includes

The project owner confirmed permission to publish the included materials on 22 December 2026. The [team credits](../README.md#original-student-team) describe each contributor’s role. No project-wide license has been selected. Check with the contributors before redistributing their work. Third-party dependencies and data sources retain their respective terms.

The repository includes the integrated source, migrations, setup templates, synthetic demo screenshots, the original 24-hour reference and five reviewed hourly models in one data-only JSON file. The [research guide](RESEARCH.md) describes the release digest, evaluation and replay. Historical datasets and the unselected model candidates remain excluded.

**Earlier commits.** This update preserves the original repository history. Older revisions contain development data and a serialized model that are excluded from the restored version. Use the current branch for setup. Do not load legacy model artifacts or reuse historical configuration. The packaging checks below cover the restored files only.

## Before running a fork

- Follow the [installation guide](INSTALL.md) to create your own configuration. Never reuse someone else's credentials or copy an existing database into a new installation.
- Keep filled environment files, private keys, identity documents, database exports, logs and locally trained artifacts out of Git. Review staged files and scan the exact revision before sharing changes.
- Review dependency advisories for your installation. The counts below describe a specific test run.

## Security work requiring separate review

- [ ] **Earlier installations.** Treat any previously shared administrator or database credentials as exposed. Rotate them with a recovery plan, verify each client and retire old access. Manage document encryption keys separately.
- [ ] **KYC migration.** New document contents use authenticated envelopes. The legacy reader can still encounter unencrypted historical files. Inventory by format, back up data and keys separately, rehearse on copies and verify owner binding, byte digests, authorized reads and recovery. Use an audited migration with reversible cutover. No automatic migration or deletion.
- [ ] **Key custody.** Review wrapping-key ownership, version retention, secure backups, access auditing, incident response and restoration drills. Keep the passport encryption key, uniqueness salt, wrapping key and service secrets independent. A private local key directory alone is insufficient for production.
- [ ] **Session storage.** Access and refresh credentials remain accessible to JavaScript in localStorage. Cross-tab coordination reduces rotation races. It does not protect against injected scripts. Review an HttpOnly, Secure cookie design, CSRF defenses, origin checks, logout, multi-tab behavior and user migration separately.
- [ ] **Dependencies.** The clean macOS audit found zero npm production findings at that snapshot and 18 moderate development entries in the core Jest and coverage dependency tree, including glob and minimatch. Restrict untrusted test input and configurations. Evaluate supported upstream updates under regression before changing lockfiles.
- [ ] **Python.** Release metadata showed 10 Starlette 0.49.3, 12 pip 24.0 and three setuptools 79.0.1 advisory records including aliases. The JSON service does not use all affected framework features, but routing and headers remain relevant. Packaging risks apply during installs and builds. Review each [Starlette](https://pypi.org/pypi/starlette/0.49.3/json), [pip](https://pypi.org/pypi/pip/24.0/json) and [setuptools](https://pypi.org/pypi/setuptools/79.0.1/json) entry and its aliases. Test supported upgrades in isolation. Counts may change as advisories are updated.
- [ ] Keep live orders, automated ingestion, settlement and training disabled. Independently review access control, data retention and operational recovery before any broader deployment. The central hash chains do not provide independent external attestation.

[Verification scope](TESTS.md) · [Project overview](../README.md)

## Packaging controls

This repository contains the three students' source and the later integrated fixes. The 16 migration files match the restored application. The runner checks [earlier filenames](../backend/server/src/db/migration-names.json) when reading migration records. The existing runner expects them in `backend/server/src/db/migrations`. Registration examples use the reserved example.com domain. Repository settings allow the four environment examples, workspace tasks and plain JSON reference coefficients. Review scans compare candidate text against local sensitive settings without emitting their values, check for credential formats and machine-specific paths, inspect staged files, compare SHA-256 hashes, test ignore rules and inspect the synthetic screenshots. Scans reduce exposure risk but cannot certify absence of secrets. No license or repository history is inferred from this package.

Excluded material includes private session and upload files, market and anomaly datasets, private test harnesses, unselected model candidates, serialized anomaly detectors, maintenance scripts that change signals, superseded SQL setup, one-off PowerShell demos and live database connection tests. The [installation tools](INSTALL.md) and [safe checks](TESTS.md) replace their onboarding role.

**Full-mode recovery needs review.** An observed sleep/wake interruption coincided with an unconfirmed ledger administration insert. Later ticks recovered, but an incomplete administration record remained. Verify evidence before any repair. Do not retry a financial action, edit a block or infer completion from a later successful check. This issue is outside controlled startup.
