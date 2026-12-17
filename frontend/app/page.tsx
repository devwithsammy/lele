import { site } from '@/lib/site';

// Set in frontend/.env. The link is hidden when it is empty.
const coffeeUrl = process.env.NEXT_PUBLIC_BUYMEACOFFEE_URL?.trim();

export default function Home() {
  return (
    <main>
      <header className="brand">
        <span className="glyph" aria-hidden="true">{site.glyph}</span>
        <strong>{site.name}</strong>
        {coffeeUrl && (
          <a className="coffee" href={coffeeUrl} target="_blank" rel="noopener noreferrer">
            <span aria-hidden="true">☕</span> Buy me a coffee
          </a>
        )}
      </header>

      <section className="hero">
        <h1>{site.tagline}</h1>
        <p>{site.description}</p>
      </section>

      <section className="features" aria-label="Features">
        {site.features.map((feature) => (
          <article key={feature.title}>
            <h2>{feature.title}</h2>
            <p>{feature.text}</p>
          </article>
        ))}
      </section>

      <footer>
        {site.note && <p>{site.note}</p>}
        <p>{site.name} is {site.meaning}.</p>
      </footer>
    </main>
  );
}
