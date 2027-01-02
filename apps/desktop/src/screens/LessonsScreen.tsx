import type { Target } from '@coff/canvas';
import { filesOf, isIdf, kindOf, lessonChips, lessonProject, mainOf, needsOf, type Lesson } from '@coff/project';
import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLesson } from '../content.ts';
import { known, useExamples } from '../examples.ts';
import { FACETS, findLessons, SORTS, sortLessons, type Facet, type Listed, type Sort } from '../find-lessons.ts';
import { highlight, type Written } from '../highlight.ts';
import { EMPTY, isFiltered, pagesOf, PER, readView, withPer, withPick, writeView, type View } from '../lesson-pages.ts';
import { namesOf } from '../names.ts';
import { Button, CopyButton } from '../parts/Button.tsx';
import { Ink } from '../code/Ink.tsx';
import { ExampleFilters, PickedFilters } from '../parts/ExampleFilters.tsx';
import { Linked, LinkScope } from '../parts/Linked.tsx';
import { LessonCards } from '../parts/LessonCards.tsx';
import { LessonStage, useLessonProject } from '../parts/LessonStage.tsx';
import { useNeedName } from '../parts/Needs.tsx';
import { Pager } from '../parts/Pager.tsx';
import { Instead, SearchField } from '../parts/Shelf.tsx';
import { app, openProject, routeHash, useApp, useText, wantSwap } from '../store.ts';
import { askView } from '../tiles/view-choice.ts';
import { CHIPS } from '../texts-chips.ts';
import { EX, FACET, LEVEL, SORT, TOPIC } from '../texts-examples.ts';
import { MACHINE } from '../texts-machine.ts';
import { SWAP } from '../texts-swap.ts';
import { T } from '../texts.ts';
import '../style-examples.css';
import '../style-files.css';

/** The list as it was left, so that the way back from an example leads to the same place in it. */
const left = { search: '', top: 0, id: '', back: false };
const listHash = (search: string) => routeHash({ screen: 'lessons', ...(search && { search }) });
const scroller = () => document.querySelector<HTMLElement>('main.screen');

export function LessonsScreen({ id, search }: { id?: string; search: string }) {
  const examples = useExamples();
  const lesson = useLesson(id);
  if (id && lesson) return <LessonPage key={id} lesson={lesson} listed={examples?.find((e) => e.id === id)} />;
  // An address that names no example leads to the list. Until that is known there is nothing to show.
  if (!examples || (id && examples.some((e) => e.id === id))) return null;
  return <ExampleList examples={examples} search={id ? '' : search} />;
}

function ExampleList({ examples, search }: { examples: Listed[]; search: string }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const view = useMemo(() => readView(search), [search]);

  // What is typed filters at once and goes into the address a moment later.
  const [typed, setTyped] = useState(view.query);
  const sent = useRef(view.query);
  const show = (next: View, instead = false) => {
    sent.current = next.query.trim();
    const hash = listHash(writeView(next));
    if (instead) location.replace(hash);
    else location.hash = hash;
  };
  useEffect(() => {
    if (view.query === sent.current) return;
    sent.current = view.query;
    setTyped(view.query);
  }, [view.query]);
  useEffect(() => {
    if (typed.trim() === sent.current) return;
    const timer = setTimeout(() => show({ ...view, query: typed, page: 1 }, true), 250);
    return () => clearTimeout(timer);
  }, [typed, view]);

  const query = useDeferredValue(typed);
  const { hits, counts, instead } = useMemo(() => findLessons(examples, { ...view, query }, known, lang), [examples, view, query, lang]);
  const sorted = useMemo(() => sortLessons(hits, view.sort, lang, instead ?? query), [hits, view.sort, lang, query, instead]);
  const pages = pagesOf(sorted.length, view.per);
  const page = query.trim() === view.query ? Math.min(view.page, pages) : 1;
  const from = (page - 1) * view.per;
  const now = { ...view, query: typed, page };
  const pick = (facet: Facet, value: string | undefined) => show(withPick(now, facet, value));

  const [open, setOpen] = useState(false);
  const list = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const box = scroller();
    if (!box) return;
    const back = left.back && left.search === search;
    box.scrollTop = back ? left.top : 0;
    if (back) box.querySelector<HTMLElement>(`a[href="${CSS.escape(routeHash({ screen: 'lessons', id: left.id }))}"]`)?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    left.search = search;
    return () => void (left.top = scroller()?.scrollTop ?? 0);
  }, [search]);
  // Another page or filter starts at the top of the list. With a new page the keyboard goes there, too.
  const shown = useRef({ search, page });
  useEffect(() => {
    const [was, head] = [shown.current, list.current!];
    shown.current = { search, page };
    if (was.search === search && was.page === page) return;
    if (head.getBoundingClientRect().top < scroller()!.getBoundingClientRect().top) head.scrollIntoView();
    if (was.page !== page && document.activeElement?.closest('.pager')) (head.scrollIntoView(), head.focus({ preventScroll: true }));
  }, [search, page]);

  const number = new Intl.NumberFormat(lang);
  const filters = FACETS.filter((f) => view[f] !== undefined).length;
  // A button that takes a filter away is gone afterwards, so the keyboard moves on to the list.
  const toList = () => list.current?.focus({ preventScroll: true });
  return (
    <div className="page wide examples">
      <header className="page-head">
        <h1>{text(T.lessons)}</h1>
        <SearchField value={typed} onChange={setTyped} label={text(T.searchLessons)} />
      </header>
      <div className="examples-body">
        <Button className="examples-open" icon="panel" label={filters ? `${text(EX.filter)} (${filters})` : text(EX.filter)} aria-expanded={open} aria-controls="example-filters" onClick={() => setOpen(!open)} />
        <aside id="example-filters" className={open ? 'open' : undefined} aria-label={text(EX.filters)}>
          <ExampleFilters examples={examples} counts={counts} view={now} onPick={pick} />
          {sorted.length > 0 && <Button className="examples-show" label={text(sorted.length === 1 ? EX.showOne : EX.show).replace('{0}', number.format(sorted.length))} onClick={() => (flushSync(() => setOpen(false)), list.current!.scrollIntoView(), toList())} />}
        </aside>
        <section>
          <div className="examples-head">
            <h2 ref={list} tabIndex={-1} aria-live="polite">
              {text(sorted.length === 1 ? EX.one : EX.count).replace('{0}', number.format(sorted.length))}
              {pages > 1 && <span>{`${number.format(from + 1)}-${number.format(Math.min(from + view.per, sorted.length))}`}</span>}
            </h2>
            <label>
              <span>{text(EX.sort)}</span>
              <select value={view.sort} onChange={(e) => show({ ...now, sort: e.target.value as Sort, page: 1 })}>
                {SORTS.map((s) => (
                  <option key={s} value={s}>
                    {text(SORT[s])}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{text(EX.per)}</span>
              <select value={view.per} onChange={(e) => show(withPer(now, Number(e.target.value)))}>
                {PER.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          </div>
          {isFiltered(now) && <PickedFilters view={now} onPick={(f) => (toList(), pick(f, undefined))} onClear={() => (toList(), setTyped(''), show({ ...EMPTY, sort: view.sort, per: view.per }))} />}
          <Instead word={instead} />
          {sorted.length ? (
            <LessonCards lessons={sorted.slice(from, from + view.per)} also={(l) => text(LEVEL[l.level])} numbered={false} />
          ) : (
            <p className="examples-none">
              <strong>{text(query.trim() ? EX.notFound : EX.nothing)}</strong> {text(query.trim() ? EX.notFoundTip : EX.nothingTip)}
            </p>
          )}
          <Pager page={page} pages={pages} to={(p) => listHash(writeView({ ...now, page: p }))} />
        </section>
      </div>
    </div>
  );
}

function Program({ name, many, words, written }: { name: string; many: boolean; words: string; written: Written }) {
  const text = useText();
  return (
    <>
      {many && <h3 className="file-name">{name}</h3>}
      <pre className="code">
        <code>
          <Ink pieces={highlight(words, written)} />
        </code>
      </pre>
      <CopyButton label={text(T.copyCode)} words={() => words} />
    </>
  );
}

/** With which tool a program gets onto a real board. */
const toolOf = (language: string | undefined, program: string) => (language === 'python' ? T.codeNotePython : language ? MACHINE.codeNote : /\bvoid\s+app_main\s*\(/.test(program) ? T.codeNoteIdf : T.codeNote);

function LessonPage({ lesson, listed }: { lesson: Lesson; listed: Listed | undefined }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const [step, setStep] = useState(0);
  const [flashed, setFlashed] = useState<Target[]>([]);
  const { items, ready, project, fit, setDrive } = useLessonProject(lesson);
  const nameOfNeed = useNeedName(items);
  const { code } = lesson;
  /** Boards with a program of their own beside the one that the lesson is about. */
  const others = lessonProject(lesson, lang).items.filter((i) => i.code);
  const names = useMemo(() => namesOf(project, items, text), [project, items, text]);
  const main = others.length ? project.items.find((i) => items.get(i.item)?.kind === 'board') : undefined;
  // Its own files and those of the libraries that it brings along.
  const further = [...(lesson.files?.[lang] ?? []), ...filesOf(lesson.project.libraries)];
  const chips = Object.entries(lessonChips(lesson, lang) ?? {});
  useLayoutEffect(() => {
    const box = scroller();
    if (box) box.scrollTop = 0;
    return () => {
      // Only when the list comes right after this page.
      [left.id, left.back] = [lesson.id, true];
      queueMicrotask(() => (left.back = false));
    };
  }, []);
  return (
    <LinkScope project={project} items={items} onShow={setFlashed}>
      <div className="item lesson">
        <LessonStage {...{ lesson, items, ready, project, fit, setDrive }} pointed={lesson.steps[step]?.pins ?? []} flashed={flashed} />
        <section className="item-text">
          <Button look="plain" icon="back" label={text(T.lessons)} onClick={() => (location.hash = listHash(left.search))} />
          <h1>{text(lesson.title)}</h1>
          <p className="lead">
            <Linked words={lesson.summary} />
          </p>
          {listed && (
            <p className="lesson-about">
              {text(FACET.topic)}:{' '}
              {listed.topics.map((topic, i) => (
                <Fragment key={topic}>
                  {i > 0 && ', '}
                  <a href={listHash(`topic=${topic}`)}>{text(TOPIC[topic])}</a>
                </Fragment>
              ))}
              <i aria-hidden="true">·</i>
              <span>
                {text(FACET.level)}: <a href={listHash(`level=${listed.level}`)}>{text(LEVEL[listed.level])}</a>
              </span>
              <i aria-hidden="true">·</i>
              {`${lesson.minutes} ${text(T.minutes)}`}
            </p>
          )}
          {/* The program finds its board only when the parts are there. */}
          <div className="actions">
            <Button look="main" icon="wire" label={text(T.startLesson)} disabled={!ready} onClick={() => void openProject({ ...structuredClone(project), name: text(lesson.title) }).then(() => lesson.view === 'blocks' && askView(app().id, 'tiles'))} />
            {code && <Button icon="swap" label={text(SWAP.lesson)} disabled={!ready} onClick={() => (wantSwap(), void openProject({ ...structuredClone(project), name: text(lesson.title) }))} />}
          </div>
          {ready && (
            <p className="need-line">
              <strong>{text(T.needs)}: </strong>
              {[...needsOf(lesson.project, items).map((n) => (n.count > 1 ? `${n.count} × ` : '') + nameOfNeed(n)), `${lesson.project.wires.length} ${text(T.wires)}`].join('; ')}
            </p>
          )}
          <ol className="steps">
            {lesson.steps.map((s, i) => (
              <li key={s.title.en}>
                <button type="button" aria-expanded={i === step} onClick={() => (setStep(i), setFlashed([]))}>
                  {text(s.title)}
                </button>
                {i === step && (
                  <p>
                    <Linked words={s.text} ends={s.pins ?? []} />
                  </p>
                )}
              </li>
            ))}
          </ol>
          {code && (
            <>
              <h2>
                {text(T.code)}
                {main && `: ${names.get(main.uid)}`}
              </h2>
              <p className="quiet">{text(toolOf(lesson.language, code[lang]))}</p>
              <Program name={mainOf(lesson.language, isIdf(code[lang]))} many={further.length > 0 || lesson.language === 'assembly'} words={code[lang]} written={lesson.language ?? false} />
              {further.map((f) => (
                <Program key={f.name} name={f.name} many words={f.text} written={kindOf(f.name) === 'python' ? 'python' : kindOf(f.name) === 'assembly' && 'assembly'} />
              ))}
            </>
          )}
          {chips.length > 0 && (
            <>
              <h2>{text(CHIPS.ofChip)}</h2>
              <p className="quiet">{text(CHIPS.ofChipText)}</p>
              {chips.map(([name, chip]) => (
                <Program key={name} name={`${name}.chip.c`} many words={chip.program} written={false} />
              ))}
            </>
          )}
          {others.map((i) => (
            <Fragment key={i.uid}>
              <h2>
                {text(T.code)}: {names.get(i.uid)}
              </h2>
              {toolOf(i.language, i.code!) !== (code && toolOf(lesson.language, code[lang])) && <p className="quiet">{text(toolOf(i.language, i.code!))}</p>}
              <pre className="code">
                <code>
                  <Ink pieces={highlight(i.code!, i.language === 'python' || i.language === 'assembly' ? i.language : false)} />
                </code>
              </pre>
              <CopyButton label={text(T.copyCode)} words={() => i.code!} />
            </Fragment>
          ))}
          {lesson.questions.map((q) => (
            <details key={q.ask.en} className="question">
              <summary>{text(q.ask)}</summary>
              <p>
                <Linked words={q.answer} />
              </p>
            </details>
          ))}
        </section>
      </div>
    </LinkScope>
  );
}
