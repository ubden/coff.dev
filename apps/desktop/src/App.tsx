import { Component, lazy, Suspense, type ReactNode } from 'react';
import { hasFaults, hasKits, hasLessons } from './content.ts';
import { AppMenu } from './parts/AppMenu.tsx';
import { Arrivals } from './parts/Arrivals.tsx';
import { Button } from './parts/Button.tsx';
import { Icon } from './parts/Icon.tsx';
import { LoadDoor } from './parts/LoadDoor.tsx';
import { MenuBar } from './parts/Menu.tsx';
import { Report } from './parts/Report.tsx';
import { UpdateFlag } from './parts/UpdateBox.tsx';
import { noteTrouble } from './report.ts';
import { AboutScreen } from './screens/AboutScreen.tsx';
import { CompareScreen, FIRST_BOARDS } from './screens/CompareScreen.tsx';
import { DeskScreen } from './screens/DeskScreen.tsx';
import { FaultsScreen } from './screens/FaultsScreen.tsx';
import { HomeScreen } from './screens/HomeScreen.tsx';
import { ItemScreen } from './screens/ItemScreen.tsx';
import { KitsScreen } from './screens/KitsScreen.tsx';
import { LessonsScreen } from './screens/LessonsScreen.tsx';
import { LiveScreen } from './screens/LiveScreen.tsx';
import { PartsScreen } from './screens/PartsScreen.tsx';
import { ToolsScreen } from './screens/ToolsScreen.tsx';
import { app, go, routeHash, say, setLang, setLook, useApp, useText, type Route } from './store.ts';
import { LIVE } from './texts-live.ts';
import { T, TOOL } from './texts.ts';
import { updates } from './update.ts';

// Most people never open it.
const AssistantScreen = lazy(() => import('./screens/AssistantScreen.tsx').then((m) => ({ default: m.AssistantScreen })));

/** Where our page is, seen from the preview that stands on it. */
const SITE = import.meta.env['VITE_SITE'] as string | undefined;

export function App() {
  const route = useApp((s) => s.route);
  const notice = useApp((s) => s.notice);
  const lang = useApp((s) => s.lang);
  const look = useApp((s) => s.look);
  const text = useText();

  const message = notice && (
    <div className="notice" role="alert">
      <span>{text(notice.text)}</span>
      {notice.act && <Button label={text(notice.act.label)} onClick={notice.act.run} />}
      <Button look="plain" icon="close" label={text(T.close)} onClick={() => say(null)} />
    </div>
  );

  if (route.screen === 'live')
    return (
      <>
        {message}
        <main className="screen live-screen">
          <Guard>
            <LiveScreen key={route.id} id={route.id} />
          </Guard>
        </main>
      </>
    );

  let screen: ReactNode;
  if (route.screen === 'desk') screen = <DeskScreen />;
  else if (route.screen === 'parts') screen = <PartsScreen />;
  else if (route.screen === 'item') screen = <ItemScreen key={route.id} id={route.id} />;
  else if (route.screen === 'compare') screen = <CompareScreen ids={route.ids.length ? route.ids : FIRST_BOARDS} />;
  else if (route.screen === 'faults') screen = <FaultsScreen query={route.query} />;
  else if (route.screen === 'lessons') screen = <LessonsScreen {...(route.id ? { id: route.id } : {})} search={route.search ?? ''} />;
  else if (route.screen === 'kits') screen = <KitsScreen {...(route.id ? { id: route.id } : {})} />;
  else if (route.screen === 'tools') screen = <ToolsScreen {...(route.id ? { id: route.id } : {})} />;
  else if (route.screen === 'about') screen = <AboutScreen />;
  else if (route.screen === 'assistant') screen = <Suspense><AssistantScreen /></Suspense>;
  else screen = <HomeScreen />;

  const link = (to: Route, label: string, also: Route['screen'][] = []) => (
    <a href={routeHash(to)} aria-current={route.screen === to.screen || also.includes(route.screen) ? 'page' : undefined}>
      {label}
    </a>
  );
  return (
    <>
      <nav className="bar">
        <a href="#/" className="brand" aria-label={`Coff.dev, ${text(T.home)}`}>
          <Mark />
          Coff<span>.dev</span>
        </a>
        {route.screen === 'desk' ? (
          <MenuBar />
        ) : (
          <div className="bar-links">
            {app().history.now.items.length > 0 && link({ screen: 'desk' }, text(T.circuit))}
            {hasLessons && link({ screen: 'lessons' }, text(T.lessons))}
            {hasKits && link({ screen: 'kits' }, text(T.kits))}
            {link({ screen: 'parts' }, text(T.parts), ['item', 'compare'])}
            {link({ screen: 'tools' }, text(TOOL.all), ['assistant'])}
            {hasFaults && link({ screen: 'faults', query: '' }, text(T.faults))}
            {link({ screen: 'about' }, text(T.about))}
          </div>
        )}
        <UpdateFlag />
        {SITE && (
          <a className="update-flag" href={`${SITE}${lang === 'tr' ? 'tr/' : ''}#download`} title={text(LIVE.downloadHint)}>
            <Icon name="save" />
            {text(LIVE.download)}
          </a>
        )}
        <Button look="plain" icon={look === 'dark' ? 'sun' : 'moon'} label={text(look === 'dark' ? T.lookLight : T.lookDark)} onClick={() => setLook(look === 'dark' ? 'light' : 'dark')} />
        <button type="button" className="lang" lang={lang === 'tr' ? 'en' : 'tr'} onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}>
          {text(T.language)}
        </button>
      </nav>
      {message}
      <main key={route.screen} className={route.screen === 'desk' ? 'screen still' : 'screen'}>
        <Guard key={route.screen === 'compare' || (route.screen === 'lessons' && !route.id) ? route.screen : routeHash(route)}>{screen}</Guard>
      </main>
      <Arrivals />
      <LoadDoor />
      <AppMenu />
    </>
  );
}

/** Keeps the rest of the window alive when one screen fails. */
class Guard extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };

  static getDerivedStateFromError(e: unknown): { error: string } {
    noteTrouble(e);
    return { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }

  override render(): ReactNode {
    return this.state.error === null ? this.props.children : <Crashed error={this.state.error} />;
  }
}

function Crashed({ error }: { error: string }) {
  const text = useText();
  return (
    <div className="page">
      <h1>{text(T.crashed)}</h1>
      <p className="lead">{text(T.crashedText)}</p>
      <pre className="code">{error}</pre>
      <div className="actions">
        <Button look="main" label={text(T.home)} onClick={() => go({ screen: 'home' })} />
      </div>
      <Report about={updates.state.about} />
    </div>
  );
}

/** A contact with a live middle, the way pins look on the desk. */
function Mark() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.4" fill="none" stroke="#c8d0d4" strokeWidth="3.2" />
      <circle cx="12" cy="12" r="4.2" fill="#2fd86f" />
    </svg>
  );
}
