# Roles and approvals

Data housekeeping is a human decision process. The agent gathers evidence, proposes a recommendation, and prepares documents and scripts. It never becomes an owner, approver, or executor.

| Role | Responsibility |
| --- | --- |
| Data owner | Approves housekeeping decisions; accountable for the data and its use. |
| Data steward | Maintains classification, retention rules, legal hold, and the register. |
| Custodian (DBA or engineer) | Runs approved scripts and records the result. |
| Agent | Runs metadata queries, compiles evidence, proposes recommendations, drafts decisions, reports, and scripts. |

## Approval rules

- Every decision records `approved_by` and `approved_at` from an explicit human statement. Never infer an approval from silence or from the agent's own recommendation.
- Destruction (`dispose`, and the final drop after an approved archive) requires approval from both the data owner and the data steward. If one person holds both roles in a small team, record that the same person gave both approvals.
- `archive` requires the data owner's approval and a named archive location.
- `observe`, `optimize`, `keep`, and `needs_owner` do not authorize scripts.
- Decision records are created only for `archive`, `dispose`, or `dispose_due`; never create one for `keep`, `observe`, `optimize`, or `needs_owner`.
- A table with no owner stops at `needs_owner`. The agent must not choose or invent an owner; the owner must be supplied by a person responsible for the data.

## Blocking conditions

| Condition | Result |
| --- | --- |
| Owner is empty | `needs_owner`; no decision or scripts. |
| `legal_hold: true` | `keep`, even if someone asks for destruction; state the legal hold reason. |
| `keep_until` later than `dispose_by` | Stop for that table; ask the data steward to fix the register, leave `recommendation` unchanged, and do not pick a date or create a decision. |
| Decision is not `approved` | No scripts. |
| User asks the agent to run DDL/DML or read table rows | Refuse, explain the rule, and offer a script or metadata summary instead. |

The agent may prepare scripts only for an approved decision. A human custodian runs them with `psql`.
