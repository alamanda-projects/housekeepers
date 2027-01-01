# DAMA-DMBOK mapping

This skill **references DAMA-DMBOK2** (Revised edition). It does not claim compliance or certification, and it does not reproduce DMBOK text. Summaries below are written in our own words.

## Data lifecycle

DMBOK2 describes the data lifecycle as Plan, Design & Enable, Create/Obtain, Store/Maintain, Use, Enhance, and Dispose of (Chapter 1, pp. 30–31). This skill works in **Store/Maintain, Use, and Dispose of**.

## Mapping

| Skill rule or practice | DMBOK2 chapter | Page |
| --- | --- | --- |
| Data owner is accountable for decisions; data steward maintains definitions and controls | 3 Data Governance | 79 |
| DBA as custodian who executes changes | 6 Data Storage and Operations | 169 |
| Capacity and growth, including indexes | 6 Data Storage and Operations | 191 |
| Archive and periodic restore testing | 6 Data Storage and Operations | 184 |
| Destruction of obsolete data no longer required to be kept; recovery must not be possible | 6 Data Storage and Operations | 186 |
| Retention policy is the basis for archive and destruction; keeping too long is also a risk | 6 Data Storage and Operations | 188 |
| Retention and disposal schedules | 9 Document and Content Management | 311 |
| Legal hold continues to apply after retention expires | 9 Document and Content Management | 307 |
| Steward determines the confidentiality/sensitivity level | 7 Data Security | 242 |
| Focus on important data; reduce redundant, obsolete, and trivial (ROT) data | 1 Data Management | 32 |

The register and decision records also relate to Chapter 12 (Metadata Management), and labelled evidence relates to Chapter 13 (Data Quality Management).

## What is not from DMBOK

These are initial housekeepers policies, not DAMA requirements:

- Default thresholds `active_days: 7`, `idle_days: 90`, and `min_size: 1GB`.
- The default `quarantine_days: 30`.
- The ordered recommendation table in the skill workflow (first matching rule wins).
- The requirement for two-person approval (data owner and data steward) for destruction.

## Verification status

The chapter and page mapping above was matched against DAMA-DMBOK2, Revised edition, on 2026-12-31. Page numbers follow the printed page numbers in the book. It has not been re-verified against another edition or printing. Because the book is copyrighted, only paraphrased summaries and citations are included; verify page numbers against your own copy if you quote them in an audit.
