import { useId, useState } from 'react';
import { Icon } from './ui';

const TOPICS = [
  {
    tone: 'danger',
    kicker: 'Exposed by output',
    title: 'P2PK & Taproot',
    body: 'Bare pay-to-pubkey outputs and Taproot addresses carry the public key itself. It’s public the moment coins arrive.',
  },
  {
    tone: 'latent',
    kicker: 'Exposed by spending',
    title: 'P2PKH, P2SH-P2WPKH, P2WPKH',
    body: 'These only publish a hash. The public key appears on-chain with the first spend, so anything left on the address after that sits behind a known key.',
  },
  {
    tone: 'reused',
    kicker: 'Reuse',
    title: 'Why it matters',
    body: 'Receiving twice to one address links payments together, and it’s how coins end up behind revealed keys: the property a future quantum attacker would need.',
  },
] as const;

/** The landing-page explainer, folded away behind a quiet toggle. */
export function LearnMore() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="learn" data-open={open || undefined}>
      <button
        type="button"
        className="learn-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? 'Show less' : 'Learn more'}
        <Icon.down />
      </button>
      <div className="learn-panel" id={id} inert={!open}>
        <div className="learn-inner">
          <div className="learn-grid">
            {TOPICS.map((t) => (
              <div key={t.kicker} className="learn-item">
                <span className="kicker" data-risk={t.tone}>
                  {t.kicker}
                </span>
                <h3>{t.title}</h3>
                <p>{t.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
