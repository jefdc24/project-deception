import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, WifiOff } from 'lucide-react';
import { clearError, useNet } from './net';
import { sfx } from './audio';
import { Backdrop, PhaseInterstitial, Sidebar, TopBar, cx } from './ui';
import { Create, Intro, Join, Menu } from './screens/Front';
import { Lobby } from './screens/Lobby';
import { Reveal } from './screens/Reveal';
import { Briefing } from './screens/Briefing';
import { Mission } from './screens/Mission';
import { Debrief } from './screens/Debrief';
import { Investigation } from './screens/Investigation';
import { Vote } from './screens/Vote';
import { Results, Stats } from './screens/Results';
import { LastShot } from './screens/LastShot';

type FrontView = 'intro' | 'menu' | 'create' | 'join';

export default function App() {
  const { pub, priv, error, status } = useNet();
  const roomParam = new URLSearchParams(location.search).get('room') || undefined;
  const [view, setView] = useState<FrontView>('intro');
  const [showStats, setShowStats] = useState(false);
  const prevPlayers = useRef(0);

  useEffect(() => {
    const n = pub?.players.length ?? 0;
    if (pub?.phase === 'lobby' && n > prevPlayers.current && prevPlayers.current > 0) sfx('join');
    prevPlayers.current = n;
  }, [pub?.players.length, pub?.phase]);

  useEffect(() => {
    if (pub?.phase !== 'results') setShowStats(false);
  }, [pub?.phase]);

  // Every new screen starts at the top.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pub?.phase, pub?.missionIndex, pub?.gameNumber, showStats, view, !!pub]);

  useEffect(() => {
    if (!error) return;
    sfx('error');
    const t = setTimeout(clearError, 3500);
    return () => clearTimeout(t);
  }, [error]);

  // After leaving a room, land on the menu.
  const hadRoom = useRef(false);
  useEffect(() => {
    if (pub) hadRoom.current = true;
    else if (hadRoom.current) {
      hadRoom.current = false;
      setView('menu');
    }
  }, [pub]);

  // Subtle hover ticks on desktop (pointer devices only).
  useEffect(() => {
    if (!matchMedia('(hover: hover)').matches) return;
    let last: Element | null = null;
    let at = 0;
    const over = (e: PointerEvent) => {
      const el = (e.target as Element).closest('button:not(:disabled), a');
      if (!el || el === last) return;
      last = el;
      const now = performance.now();
      if (now - at > 70) sfx('hover');
      at = now;
    };
    const out = (e: PointerEvent) => {
      if (!(e.relatedTarget as Element | null)?.closest?.('button, a')) last = null;
    };
    addEventListener('pointerover', over);
    addEventListener('pointerout', out);
    return () => {
      removeEventListener('pointerover', over);
      removeEventListener('pointerout', out);
    };
  }, []);

  const tone = priv?.role && pub && pub.phase !== 'lobby' ? priv.role : undefined;

  let body: React.ReactNode;
  if (!pub || !priv) {
    let front: React.ReactNode;
    if (view === 'intro') front = <Intro onDone={() => setView(roomParam ? 'join' : 'menu')} />;
    else if (view === 'create') front = <Create onBack={() => setView('menu')} />;
    else if (view === 'join') front = <Join onBack={() => setView('menu')} initialCode={roomParam} />;
    else front = <Menu go={setView} />;
    body = (
      <div key={view} className="screen-in">
        {front}
      </div>
    );
  } else {
    let screen: React.ReactNode = null;
    switch (pub.phase) {
      case 'lobby':
        screen = <Lobby pub={pub} priv={priv} />;
        break;
      case 'reveal':
        screen = <Reveal pub={pub} priv={priv} />;
        break;
      case 'briefing':
        screen = <Briefing pub={pub} priv={priv} />;
        break;
      case 'mission':
        screen = <Mission pub={pub} priv={priv} />;
        break;
      case 'debrief':
        screen = <Debrief pub={pub} priv={priv} />;
        break;
      case 'investigation':
        screen = <Investigation pub={pub} priv={priv} />;
        break;
      case 'vote':
      case 'runoff':
        screen = <Vote pub={pub} priv={priv} />;
        break;
      case 'lastshot':
        screen = <LastShot pub={pub} priv={priv} />;
        break;
      case 'results':
        screen = showStats ? <Stats pub={pub} priv={priv} onBack={() => setShowStats(false)} /> : <Results pub={pub} priv={priv} onStats={() => setShowStats(true)} />;
        break;
    }
    const withSidebar = !['lobby', 'results'].includes(pub.phase);
    body = (
      <>
        <TopBar pub={pub} tickTimer={pub.phase === 'vote' || pub.phase === 'runoff' || pub.phase === 'lastshot'} />
        <div className={cx('relative z-10 mx-auto max-w-7xl px-4 lg:px-8', withSidebar && 'lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-10 xl:grid-cols-[minmax(0,1fr)_320px]')}>
          <div key={`${pub.phase}-${pub.missionIndex}-${pub.gameNumber}-${showStats}`} className="screen-in min-w-0">
            {screen}
          </div>
          {withSidebar && <Sidebar pub={pub} priv={priv} />}
        </div>
        <PhaseInterstitial pub={pub} role={priv.role} />
      </>
    );
  }

  return (
    <div className="relative min-h-[100dvh]">
      <Backdrop tone={tone} />
      {body}
      {pub && status === 'offline' && (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4">
          <div className="enter flex items-center gap-2 rounded-lg border border-signal-red/40 bg-abyss/95 px-4 py-2.5 font-mono text-xs tracking-[0.15em] text-signal-red shadow-2xl">
            <WifiOff size={14} /> SIGNAL LOST · RE-ESTABLISHING SECURE LINK
          </div>
        </div>
      )}
      {error && (
        <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div className="enter flex items-center gap-2.5 rounded-lg border border-signal-red/40 bg-abyss/95 px-4 py-3 text-sm shadow-2xl backdrop-blur">
            <AlertTriangle size={15} className="text-signal-red" />
            {error.message}
          </div>
        </div>
      )}
    </div>
  );
}
