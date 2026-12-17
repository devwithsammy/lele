import { site } from '@/lib/site';

export default function Home() {
  return (
    <main>
      <header className="brand">
        <span className="glyph" aria-hidden="true">{site.glyph}</span>
        <strong>{site.name}</strong>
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
