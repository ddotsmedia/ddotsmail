import s from '../app/landing.module.css';

/** Banner on legal pages: they are templates until a lawyer has reviewed them. */
export function LegalDraftNotice() {
  return (
    <p className={s.notice} role="note">
      <strong>Draft template.</strong> This page has not been reviewed by a lawyer yet and items in
      [brackets] still need to be filled in. It will be replaced by a reviewed version before paid
      plans open.
    </p>
  );
}
