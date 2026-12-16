import { Bookmark, Clock, Users } from 'lucide-react';
import type { SavedSessionSummary } from '../lib/firebase';

interface Props {
  sessions: SavedSessionSummary[];
  onReopenTopic: (topic: string) => void;
}

export function HistoryView({ sessions, onReopenTopic }: Props) {
  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5 space-y-1">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <Clock className="w-4 h-4" />
          Session History & Summaries
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
          Saved lessons, summaries & attendance records
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Review past Personal and Classroom sessions, attendance totals, and AI-generated summaries.
        </p>
      </div>

      {sessions.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <Bookmark className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No saved sessions yet
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Click “Save Session & Summary” inside SI-Tutor Personal or “Summarize & Save” in a Live Classroom to record your sessions here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {sessions.map((s) => (
            <article
              key={s.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="capitalize font-medium text-emerald-700 dark:text-emerald-400">
                    {s.mode.replace('_', ' ')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{s.conceptProgress}% progress</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Users className="w-3 h-3" />
                    {s.attendanceCount} attended
                  </span>
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {s.title}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                  {s.summary || `Topic: ${s.topic}`}
                </p>
              </div>

              <div className="pt-2 flex items-center justify-between border-t border-slate-100 dark:border-slate-800">
                <span className="text-xs text-slate-400 tabular-nums">
                  {s.createdAt ? new Date(s.createdAt).toLocaleDateString() : 'Saved'}
                </span>
                <button
                  type="button"
                  onClick={() => onReopenTopic(s.topic || s.title)}
                  className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  Continue in Personal Studio
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
