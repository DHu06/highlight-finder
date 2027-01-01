import { useCallback, useEffect, useRef, useState } from 'react';
import type { Shape } from '../../core/montage.ts';
import type { Api, Exported, Play, Recording } from '../api.ts';
import { clock, explain, moveEdge, plural, receive, resetEdges, title, toItem, type Item } from './plays.ts';
import { Timeline } from './Timeline.tsx';

declare global {
  interface Window { api: Api }
}

/** Seconds shown on either side of a highlight when zoomed in. */
const ZOOM_MARGIN = 10;

const reached = ({ progress }: Item) => (progress === undefined ? '…' : `${Math.round(100 * progress)}%`);

function Clock({ video, duration }: { video: HTMLVideoElement | null; duration: number }) {
  const text = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!video) return;
    let frame = 0;
    const draw = () => {
      if (text.current) text.current.textContent = clock(video.currentTime);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [video]);
  return <div className="time"><span ref={text}>0:00.0</span> <small>/ {clock(duration)}</small></div>;
}

export function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [currentId, setCurrentId] = useState(-1);
  const [selected, setSelected] = useState(-1);
  /** The zoomed-in part of the timeline. It stays put while a highlight's edges are dragged. */
  const [zoom, setZoom] = useState<{ from: number; to: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [length, setLength] = useState(0);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [message, setMessage] = useState({ text: '', isError: false });
  const [exporting, setExporting] = useState<{ kind: 'clips' | 'montage'; done: number; total: number } | null>(null);
  const [shape, setShape] = useState<Shape>('wide');
  const [music, setMusic] = useState('');
  const [lastExport, setLastExport] = useState('');
  /** Where playback should pause, when only one highlight is playing. */
  const stopAt = useRef<number | null>(null);

  const current = items.find((item) => item.id === currentId);
  const plays = current?.plays ?? [];
  const play = plays[selected];
  /** In the order the list shows them. */
  const ranked = plays.map((p, index) => ({ p, index })).sort((a, b) => b.p.score - a.p.score || a.index - b.index);
  const duration = current?.duration ?? length;
  const kept = items.flatMap((item) => item.plays.filter((p) => p.keep).map(({ start, end }) => ({ id: item.id, start, end })));
  const say = (text: string, isError = false) => setMessage({ text, isError });

  const add = useCallback(async (request: Promise<Recording[]>, emptyText = '') => {
    try {
      const added = await request;
      if (added.length === 0) { setMessage({ text: emptyText, isError: false }); return; }
      setMessage({ text: '', isError: false });
      setItems((old) => [...old, ...added.map(toItem)]);
      setCurrentId((old) => (old === -1 ? added[0]!.id : old));
    } catch (error) {
      setMessage({ text: explain((error as Error).message), isError: true });
    }
  }, []);

  useEffect(() => {
    // Results can only follow the list they belong to, so start listening first.
    const stopResults = window.api.onAnalyzed((result) => setItems((old) => receive(old, result)));
    const stopProgress = window.api.onExportProgress((done) => setExporting((old) => old && { ...old, done }));
    void add(window.api.initial());
    return () => { stopResults(); stopProgress(); };
  }, [add]);

  /** The last version of each recording's highlights that was sent off to be remembered. */
  const saved = useRef(new Map<number, Play[]>());
  useEffect(() => {
    for (const { id, duration: seconds, plays: now } of items) {
      if (seconds === undefined || saved.current.get(id) === now) continue;
      saved.current.set(id, now);
      window.api.saveReview(id, { duration: seconds, plays: now });
    }
  }, [items]);

  const pauseAtEnd = (player: HTMLVideoElement) => {
    if (stopAt.current === null || player.currentTime < stopAt.current) return;
    player.pause();
    stopAt.current = null;
  };
  // Checking every frame stops on time. The video's own onTimeUpdate covers a window hidden behind others.
  useEffect(() => {
    if (!video || !playing) return;
    let frame = 0;
    const check = () => {
      pauseAtEnd(video);
      frame = requestAnimationFrame(check);
    };
    check();
    return () => cancelAnimationFrame(frame);
  }, [video, playing]);

  const seek = (time: number) => {
    stopAt.current = null;
    if (video) video.currentTime = Math.max(0, Math.min(duration, time));
  };
  const toggle = () => {
    if (!video || !current) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  };
  const around = ({ start, end }: Play) =>
    ({ from: Math.max(0, start - ZOOM_MARGIN), to: Math.min(duration, end + ZOOM_MARGIN) });
  const watch = (index: number) => {
    const next = plays[index];
    if (!video || !next) return;
    setSelected(index);
    if (zoom) setZoom(around(next));
    video.currentTime = next.start;
    stopAt.current = next.end;
    void video.play().catch(() => {});
  };
  /** Plays the highlight above or below this one in the list. */
  const step = (by: number) => {
    const now = ranked.findIndex(({ index }) => index === selected);
    const next = now === -1 ? 0 : Math.max(0, Math.min(ranked.length - 1, now + by));
    if (ranked[next]) watch(ranked[next].index);
  };
  const change = (index: number, update: (play: Play) => Play) => setItems((old) => old.map((item) =>
    item.id === currentId ? { ...item, plays: item.plays.map((p, i) => (i === index ? update(p) : p)) } : item));
  const setEdge = (edge: 'start' | 'end', time: number) => {
    if (!play) return;
    const moved = moveEdge(play, edge, time, duration);
    change(selected, () => moved);
    return moved[edge];
  };
  const open = (id: number) => {
    if (id === currentId) return;
    stopAt.current = null;
    setCurrentId(id);
    setSelected(-1);
    setZoom(null);
    setLength(0);
  };

  const save = async (kind: 'clips' | 'montage', total: number, request: () => Promise<Exported | null>) => {
    if (!kept.length || exporting) return;
    setExporting({ kind, done: 0, total });
    try {
      const result = await request();
      if (result) {
        setLastExport(result.files.at(-1) ?? '');
        const saved = kind === 'montage' ? 'Saved the montage.' : `Saved ${plural(result.files.length, 'clip')}.`;
        if (result.errors.length) say(`${saved} ${plural(result.errors.length, 'clip')} failed: ${explain(result.errors[0]!)}`, true);
        else say(saved);
      }
    } catch (error) {
      say(explain((error as Error).message), true);
    }
    setExporting(null);
  };

  const exportKept = () => save('clips', kept.length, () => window.api.exportCuts(kept));
  // Putting the finished parts together is one more step.
  const makeMontage = () => save('montage', kept.length + 1,
    () => window.api.makeMontage(kept, { shape, music: music !== '' }));
  const pickMusic = async () => {
    const name = await window.api.chooseMusic();
    if (name) setMusic(name);
  };

  const keys: Record<string, () => void> = {
    ' ': toggle,
    ArrowLeft: () => seek((video?.currentTime ?? 0) - 2),
    ArrowRight: () => seek((video?.currentTime ?? 0) + 2),
    ArrowUp: () => step(-1),
    ArrowDown: () => step(1),
    k: () => change(selected, (p) => ({ ...p, keep: !p.keep })),
    i: () => { if (video) setEdge('start', video.currentTime); },
    o: () => { if (video) setEdge('end', video.currentTime); },
    r: () => change(selected, resetEdges),
    z: () => { if (play) setZoom(zoom ? null : around(play)); },
  };
  const latestKeys = useRef(keys);
  latestKeys.current = keys;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement;
      const arrow = event.key.startsWith('Arrow');
      if (target.tagName === 'SELECT') return;
      if (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range' && arrow) return;
      if (event.key === ' ' && ['BUTTON', 'INPUT'].includes(target.tagName)) return;
      if (event.repeat && !arrow) return;
      const action = latestKeys.current[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    // After a mouse click, give the space bar back to play and pause.
    const release = (event: MouseEvent) => {
      if (event.detail > 0) (event.target as HTMLElement).closest<HTMLElement>('button, input')?.blur();
    };
    const drop = (event: DragEvent) => {
      event.preventDefault();
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length) void add(window.api.drop(files), 'No new videos in there. MP4, MKV and MOV files work.');
    };
    const allowDrop = (event: DragEvent) => event.preventDefault();
    addEventListener('keydown', press);
    addEventListener('click', release);
    addEventListener('dragover', allowDrop);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('keydown', press);
      removeEventListener('click', release);
      removeEventListener('dragover', allowDrop);
      removeEventListener('drop', drop);
    };
  }, [add]);

  const choose = (kind: 'files' | 'folder') => add(window.api.choose(kind),
    kind === 'folder' ? 'Nothing new was opened.' : '');

  if (items.length === 0) {
    return (
      <main className="welcome">
        <h1>Open a Valorant recording</h1>
        <p>Drop videos anywhere in this window, or pick them here. Everything stays on this computer.</p>
        <div className="bar">
          <button className="main" onClick={() => choose('files')}>Open videos</button>
          <button onClick={() => choose('folder')}>Open folder</button>
        </div>
        <p role="status" className={message.isError ? 'error' : ''}>{message.text}</p>
      </main>
    );
  }

  const view = zoom ?? { from: 0, to: duration || 1 };
  const reading = items.filter((item) => item.duration === undefined && !item.error).length;

  return (
    <div className="app">
      <nav aria-label="Recordings">
        <header>
          <h1>Recordings</h1>
          <span>{reading ? `Reading ${items.length - reading} of ${items.length}` : items.length}</span>
        </header>
        <div className="list">
          {items.map((item) => {
            const keeping = item.plays.filter((p) => p.keep).length;
            return (
              <button key={item.id} title={item.name} aria-current={item.id === currentId} onClick={() => open(item.id)}>
                <span>{title(item.name)}</span>
                <span className={keeping ? 'state kept' : 'state'}>
                  {item.error ? 'Failed' : item.duration === undefined ? reached(item) : keeping ? `${keeping} kept` : item.plays.length}
                </span>
              </button>
            );
          })}
        </div>
        <div className="bar">
          <button onClick={() => choose('files')}>Open videos</button>
          <button onClick={() => choose('folder')}>Folder</button>
        </div>
      </nav>

      <div className="stage">
        <video
          key={currentId} ref={setVideo} src={`recording://video/${currentId}`} preload="auto" onClick={toggle}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEmptied={() => setPlaying(false)}
          onTimeUpdate={(event) => pauseAtEnd(event.currentTarget)}
          onLoadedMetadata={(event) => setLength(event.currentTarget.duration)}
          onError={() => say('This video can’t be played here. HEVC clips may need the HEVC Video Extension from Microsoft.', true)}
        />
      </div>

      <aside aria-label="Highlights">
        <header><h1>Highlights</h1><span>Best first</span></header>
        <div className="list">
          {current?.error && <p className="error">{current.error}</p>}
          {current && !current.error && current.duration === undefined && <p>Reading the kill feed… {reached(current) !== '…' && reached(current)}</p>}
          {current?.duration !== undefined && plays.length === 0 && <p>Nothing stood out in this recording.</p>}
          {ranked.map(({ p, index }) => (
            <div key={index} className={`row${index === selected ? ' selected' : ''}`}>
              <button onClick={() => watch(index)} aria-current={index === selected}>
                <strong>{p.reasons[0]}</strong>
                <span className="range">{clock(p.start)} – {clock(p.end)}</span>
                {p.reasons.slice(1).map((reason) => <span key={reason}>{reason}</span>)}
              </button>
              <label>
                <input type="checkbox" checked={p.keep} onChange={() => change(index, (old) => ({ ...old, keep: !old.keep }))} />
                Keep
              </label>
            </div>
          ))}
        </div>
        <div className="bar">
          <button className="main" disabled={!kept.length || !!exporting} onClick={exportKept}>
            {exporting?.kind === 'clips' ? `Saving ${exporting.done} of ${exporting.total}` : kept.length ? `Export ${plural(kept.length, 'clip')}` : 'Export clips'}
          </button>
        </div>
        <section className="montage" aria-label="Montage">
          <label>Shape
            <select value={shape} onChange={(event) => { setShape(event.target.value as Shape); event.target.blur(); }}>
              <option value="wide">Wide, 16:9</option>
              <option value="tall">Vertical, 9:16</option>
            </select>
          </label>
          <div>
            <span>Music</span>
            <button onClick={pickMusic} title={music}>{music || 'Choose…'}</button>
            {music && <button onClick={() => setMusic('')}>Remove</button>}
          </div>
          <button disabled={!kept.length || !!exporting} onClick={makeMontage}>
            {exporting?.kind === 'montage' ? `Making montage, ${Math.round((100 * exporting.done) / exporting.total)}%` : 'Make a montage'}
          </button>
        </section>
      </aside>

      <section className="desk" aria-label="Player">
        <div className="bar">
          <button className="toggle" onClick={toggle}>{playing ? 'Pause' : 'Play'}<kbd>Space</kbd></button>
          <Clock video={video} duration={duration} />
          <button disabled={!play} onClick={keys.i}>Set start<kbd>I</kbd></button>
          <button disabled={!play} onClick={keys.o}>Set end<kbd>O</kbd></button>
          <button disabled={!play?.found} onClick={keys.r}>Reset<kbd>R</kbd></button>
          <button disabled={!play} onClick={keys.k}>{play?.keep ? 'Don’t keep' : 'Keep'}<kbd>K</kbd></button>
          <button disabled={!play} onClick={keys.z}>{zoom ? 'Show all' : 'Zoom in'}<kbd>Z</kbd></button>
          <div className="gap" />
          <label className="volume">Volume
            <input type="range" min="0" max="1" step="0.05" defaultValue="1"
              onChange={(event) => { if (video) video.volume = Number(event.target.value); }} />
          </label>
        </div>
        <Timeline
          video={video} duration={duration} plays={plays} selected={selected} view={view}
          onSelect={watch} onSeek={seek}
          onMoveEdge={(edge, time) => {
            video?.pause();
            const moved = setEdge(edge, time);
            if (moved !== undefined) seek(moved);
          }}
        />
        <p role="status" className={message.isError ? 'status error' : 'status'}>
          {message.text || (plays.length ? 'Up and down arrows play the next highlight. Tick the ones you want to export.' : '')}
          {lastExport && !message.isError && <button onClick={() => window.api.reveal(lastExport)}>Show in folder</button>}
        </p>
      </section>
    </div>
  );
}
