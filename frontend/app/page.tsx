import { FlightScene } from '@/components/FlightScene';
import { site } from '@/lib/site';

const external = { target: '_blank', rel: 'noopener noreferrer' };

function Mark() {
  return (
    <svg className="mark" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#fff" />
      <g fill="none" stroke="#0b5fe8" strokeWidth="4" strokeLinecap="round">
        <path d="M20 38c0-8 5.5-14 12-14s12 6 12 14" />
        <path d="M26 38c0-4 2.7-7 6-7s6 3 6 7" opacity=".7" />
      </g>
      <circle cx="32" cy="40" r="3.5" fill="#0b5fe8" />
    </svg>
  );
}

const icons = {
  cup: 'M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 2.5v3M13 2.5v3',
  download: 'M12 3v12M7 10.5l5 5 5-5M4 20.5h16',
  down: 'M12 4v16M5.5 13.5 12 20l6.5-6.5',
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={icons[name]} />
    </svg>
  );
}

export default function Home() {
  const { coffeeUrl, downloadUrl } = site;
  return (
    <>
      <div className="sky">
        <header className="wrap bar">
          <span className="brand"><Mark />{site.name}</span>
          {coffeeUrl && <a className="coffee" href={coffeeUrl} {...external}><Icon name="cup" />Buy me a coffee</a>}
        </header>
        <section className="wrap hero">
          <h1>{site.tagline.replace(', ', ',\n')}</h1>
          <div className="pitch">
            <p>{site.description}</p>
            {downloadUrl
              ? <a className="button" href={downloadUrl} {...external}><Icon name="download" />Get Lele for Windows</a>
              : <a className="button" href="#how"><Icon name="down" />See how it works</a>}
          </div>
        </section>
        <div className="wrap"><FlightScene /></div>
      </div>

      <main>
        <section className="wrap how" id="how">
          <h2>Scan, allow, pick.</h2>
          <ol>
            {site.steps.map((step, i) => (
              <li key={step.title}>
                <span className="number" aria-hidden="true">{i + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="files">
          <div className="wrap">
            <h2>What happens to your files</h2>
            <dl>
              {site.facts.map((fact) => (
                <div key={fact.title}>
                  <dt>{fact.title}</dt>
                  <dd>{fact.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="wrap needs">
          <h2>What you need</h2>
          <ul>
            {site.needs.map((need) => (
              <li key={need.title}><strong>{need.title}</strong> {need.text}</li>
            ))}
          </ul>
        </section>
      </main>

      <footer>
        <div className="wrap">
          <p className="meaning">In Hawaiian, lele means to fly.</p>
          {coffeeUrl && <a className="button" href={coffeeUrl} {...external}><Icon name="cup" />Buy me a coffee</a>}
          <p className="legal">Not affiliated with Apple or Microsoft. iPhone and Safari are trademarks of Apple Inc. Windows is a trademark of Microsoft.</p>
        </div>
      </footer>
    </>
  );
}
