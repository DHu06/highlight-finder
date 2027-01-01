import { useEffect, useRef, type PointerEvent } from 'react';
import type { Play } from '../api.ts';
import { clock } from './plays.ts';

interface Props {
  video: HTMLVideoElement | null;
  duration: number;
  plays: Play[];
  selected: number;
  /** The part of the recording on show, in seconds. */
  view: { from: number; to: number };
  onSelect(index: number): void;
  onSeek(time: number): void;
  onMoveEdge(edge: 'start' | 'end', time: number): void;
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];

export function Timeline({ video, duration, plays, selected, view, onSelect, onSeek, onMoveEdge }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const span = view.to - view.from;
  const place = (time: number) => `${(100 * (time - view.from)) / span}%`;

  // The playhead moves every frame, so it is drawn directly instead of through React.
  useEffect(() => {
    if (!video) return;
    let frame = 0;
    const draw = () => {
      const share = (video.currentTime - view.from) / span;
      if (head.current) {
        head.current.style.left = `${100 * share}%`;
        head.current.hidden = !(share >= 0 && share <= 1);
      }
      track.current?.setAttribute('aria-valuenow', video.currentTime.toFixed(1));
      track.current?.setAttribute('aria-valuetext', clock(video.currentTime));
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [video, view.from, span]);

  const timeAt = (event: PointerEvent) => {
    const box = track.current!.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    return view.from + share * span;
  };

  /** Follows the pointer from press to release. */
  const drag = (move: (time: number) => void) => ({
    onPointerDown: (event: PointerEvent) => {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      move(timeAt(event));
    },
    onPointerMove: (event: PointerEvent) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) move(timeAt(event));
    },
  });

  const step = STEPS.find((s) => span / s <= 12) ?? 3600;
  const ticks: number[] = [];
  for (let t = Math.ceil(view.from / step) * step; t < view.to - step / 3; t += step) ticks.push(t);

  return (
    <div className="tracks">
      <div className="names"><span /><span>Your kills</span><span>Highlights</span></div>
      <div
        ref={track} className="timeline" role="slider" tabIndex={0} aria-label="Position in recording"
        aria-valuemin={0} aria-valuemax={duration} aria-valuenow={0} {...drag(onSeek)}
      >
        <div className="ruler">
          {ticks.map((t) => (
            <span key={t} style={{ left: place(t) }}>{Math.floor(t / 60)}:{String(t % 60).padStart(2, '0')}</span>
          ))}
        </div>
        <div className="lane">
          {plays.flatMap((play) => play.kills).map((time) => <i key={time} className="kill" style={{ left: place(time) }} />)}
        </div>
        <div className="lane">
          {plays.map((play, i) => (
            <div
              key={play.kills[0] ?? `audio${i}`}
              className={`play${play.keep ? ' keep' : ''}${i === selected ? ' selected' : ''}`}
              style={{ left: place(play.start), width: `${(100 * (play.end - play.start)) / span}%` }}
              onPointerDown={(event) => { if (i !== selected) { event.stopPropagation(); onSelect(i); } }}
            >
              {i === selected && (['start', 'end'] as const).map((edge) => (
                <b key={edge} className={edge} title={`Drag to move the ${edge}`} {...drag((time) => onMoveEdge(edge, time))} />
              ))}
            </div>
          ))}
        </div>
        <div ref={head} className="head" />
      </div>
    </div>
  );
}
