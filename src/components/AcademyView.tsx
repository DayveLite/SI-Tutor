import { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, GraduationCap } from 'lucide-react';
import type { AudienceSegment } from '../shared/types';
import { AUDIENCE_CATALOG } from '../shared/types';
import { ACADEMY_PATHS } from '../utils/academyCatalog';

interface Props {
  selectedAudience: AudienceSegment;
  moduleProgress: Record<string, 'not_started' | 'in_progress' | 'completed'>;
  onToggleModuleComplete: (pathId: string, moduleId: string) => void;
  onLaunchModuleInTutor: (topic: string, pathId: string, moduleId: string) => void;
}

export function AcademyView({
  selectedAudience,
  moduleProgress,
  onToggleModuleComplete,
  onLaunchModuleInTutor,
}: Props) {
  const [audienceFilter, setAudienceFilter] = useState<'all' | AudienceSegment>('all');

  const filteredPaths = useMemo(() => {
    if (audienceFilter === 'all') return ACADEMY_PATHS;
    return ACADEMY_PATHS.filter((p) => p.audiences.includes(audienceFilter));
  }, [audienceFilter]);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <GraduationCap className="w-4 h-4" />
            SI-Tutor Academy
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Structured learning paths & professional development
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Curated multi-module tracks built for secondary students, university scholars,
            developers, entrepreneurs, educators, and certification candidates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="academy-audience-filter" className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Filter by profile:
          </label>
          <select
            id="academy-audience-filter"
            value={audienceFilter}
            onChange={(e) => setAudienceFilter(e.target.value as 'all' | AudienceSegment)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
          >
            <option value="all">All Learning Audiences</option>
            <option value={selectedAudience}>
              My Profile ({AUDIENCE_CATALOG.find((a) => a.id === selectedAudience)?.shortLabel})
            </option>
            {AUDIENCE_CATALOG.map((aud) => (
              <option key={aud.id} value={aud.id}>
                {aud.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {filteredPaths.map((path) => {
          const completedCount = path.modules.filter(
            (m) => moduleProgress[m.id] === 'completed'
          ).length;

          return (
            <article
              key={path.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col"
            >
              {path.imageUrl ? (
                <div className="h-44 w-full overflow-hidden bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                  <img
                    src={path.imageUrl}
                    alt={path.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="h-44 w-full bg-emerald-950 text-white border-b border-slate-200 dark:border-slate-800 px-6 py-5 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-medium text-emerald-300">
                    <span>{path.category}</span>
                    <span className="tabular-nums">{path.modules.length} modules</span>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-wider text-emerald-400 font-semibold">
                      Academy Curriculum
                    </div>
                    <div className="text-lg font-bold text-white mt-1">
                      {path.title}
                    </div>
                  </div>
                </div>
              )}

              <div className="p-6 flex-1 flex flex-col justify-between space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>{path.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{path.level}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                      {completedCount} / {path.modules.length} completed
                    </span>
                  </div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {path.title}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {path.description}
                  </p>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {path.modules.map((mod, idx) => {
                    const status = moduleProgress[mod.id] || 'not_started';
                    const isDone = status === 'completed';
                    return (
                      <div
                        key={mod.id}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label={`Mark ${mod.title} complete`}
                              onClick={() => onToggleModuleComplete(path.id, mod.id)}
                              className={`shrink-0 transition-colors cursor-pointer ${
                                isDone
                                  ? 'text-emerald-600'
                                  : 'text-slate-300 dark:text-slate-600 hover:text-emerald-500'
                              }`}
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              0{idx + 1}. {mod.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 pl-6 text-xs text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1 tabular-nums whitespace-nowrap shrink-0">
                              <Clock className="w-3 h-3 shrink-0" />
                              {mod.durationMinutes} min
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{mod.objective}</span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            onLaunchModuleInTutor(mod.starterTopic, path.id, mod.id)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Teach Live
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
