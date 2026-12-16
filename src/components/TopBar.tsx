export type AppTab = 'overview' | 'personal' | 'classroom' | 'academy' | 'history' | 'billing';

interface Props {
  activeTab: AppTab;
  userEmail: string | null;
  userName: string;
  onSelectTab: (tab: AppTab) => void;
  onAuthClick: () => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'personal', label: 'Personal' },
  { id: 'classroom', label: 'Classroom' },
  { id: 'academy', label: 'Academy' },
  { id: 'history', label: 'History' },
  { id: 'billing', label: 'Billing' },
];

export function TopBar({
  activeTab,
  userEmail,
  userName,
  onSelectTab,
  onAuthClick,
}: Props) {
  return (
    <header className="md:sticky md:top-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-13 md:h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('overview')}
          className="text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded"
        >
          SI-Tutor
        </button>

        {/* Zone 2: 5 concise single-line nav links */}
        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`text-sm font-medium whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'text-emerald-700 dark:text-emerald-400 border-emerald-600 dark:border-emerald-400'
                    : 'text-slate-600 dark:text-slate-300 border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onAuthClick}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 max-w-[180px] truncate cursor-pointer"
          >
            {userEmail ? userName : 'Sign In'}
          </button>
        </div>
      </div>

      {/* Compact mobile navigation row */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden flex items-center gap-4 px-4 py-2 border-t border-slate-100 dark:border-slate-900 overflow-x-auto"
      >
        <button
          type="button"
          onClick={() => onSelectTab('overview')}
          className={`text-xs font-medium whitespace-nowrap shrink-0 ${
            activeTab === 'overview'
              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Overview
        </button>
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            className={`text-xs font-medium whitespace-nowrap shrink-0 ${
              activeTab === item.id
                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </header>
  );
}
