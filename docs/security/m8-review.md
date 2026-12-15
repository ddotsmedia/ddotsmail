# M8 security review (templates)

Scope: packages/shared/templates.ts (renderer), packages/templates (first-party React Email), engine submit (template resolution), apps/api templates, dashboard preview, migrations 0014-0015.

## Design decision (D10)

Customers never author code. A customer template is compiled HTML/text with `{{name}}` placeholders only; the renderer has no helpers, expressions, includes or evaluation. React Email is used only for first-party mail, from a closed lookup table. No sandbox was needed because nothing customer-supplied is executed.

## Verified by tests

- Syntax allow-list: `{{{raw}}}`, `{{#if}}`, `{{> partial}}`, `{{a.b}}`, `{{ constructor.constructor(...) }}`, filters and malformed placeholders are rejected at authoring time. `${x}` and single braces are plain text.
- Values are data: inserted in one pass and never re-scanned, so a value containing `{{x}}` stays literal. HTML output escapes `& < > " ' \``; a property test shows no angle bracket or quote from a value survives in HTML. Plain-text parts are not escaped (they are text).
- Header injection: CR/LF and Unicode line separators in values are stripped from the subject; the rendered subject is re-validated (length, control characters) before it is stored.
- Variables: declared types, required-ness, defaults, unknown names and oversized values are checked at send time (422 with a stable code); undeclared placeholders are rejected when a version is saved.
- Limits: 512 KB source, 50 variables, 10 KB per value, 1 MB rendered output, 200 templates per project, 200 versions per template.
- Versions are immutable (no UPDATE privilege for app or admin roles); only a published version can be sent; publishing is audited; a new version is invisible to sends until published.
- Isolation: templates are project-scoped (another project's template is 404), RLS on both tables, composite FK from messages to versions, and the routes are in the two-tenant isolation suite.
- Preview: rendered in an iframe with `sandbox=""` (no scripts, no same-origin), no-referrer; the Playwright flow checks the attribute and the escaped output.
- First-party templates: snapshot tests for HTML and text, text props escaped, non-http(s) link props refused, subject newline-free.

## Logged for later

| #   | Item                                                                                                                                                                              | Plan                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| L31 | Authenticated system mail (verification, invites) still goes through the plain-text dev mailer; the React Email templates are built and tested but not yet wired into Better Auth | Wire when a real mail provider for system mail is configured (needs the product domain) |
| L32 | Customer HTML is not sanitized (customers may include any HTML in their own mail, as with any ESP); links are not rewritten and tracking is off (D7)                              | Content heuristics in M12 abuse controls                                                |
| L33 | No conditionals or loops in customer templates                                                                                                                                    | Only if customers ask; keep the grammar closed                                          |
| L34 | No dashboard control to publish an older version or to diff versions                                                                                                              | Later UX                                                                                |
