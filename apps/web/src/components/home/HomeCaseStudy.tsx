import { Label } from "@/components/shared/Label";
import { HOME_CASE_STUDY } from "@/content/home-case-study";

export function HomeCaseStudy() {
  const study = HOME_CASE_STUDY;

  return (
    <section id={study.id} aria-labelledby="case-study-heading" className="bg-paper py-20">
      <article className="mx-auto max-w-[760px] px-6">
        <Label>Case study</Label>
        <h2 id="case-study-heading" className="mt-6 font-serif text-4xl font-bold text-ink sm:text-5xl">
          {study.title}
        </h2>
        <div className="mt-6 space-y-5 text-base leading-relaxed text-mid-gray">
          <p>{study.summary}</p>
          <p>{study.decision}</p>
          <p>{study.result}</p>
        </div>
        <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-3 text-sm">
          {study.sources.map(({ name, url }) => (
            <li key={url}>
              <a href={url} className="font-medium text-ink underline underline-offset-4 hover:text-accent-warm">
                {name}
              </a>
            </li>
          ))}
        </ul>
      </article>
    </section>
  );
}
