import React, { useId } from 'react';
import { ChevronDown } from 'lucide-react';

interface ExpandableCardProps {
  id?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  summary?: React.ReactNode;
  icon?: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  compact?: boolean;
}

export const ExpandableCard: React.FC<ExpandableCardProps> = ({
  id,
  title,
  subtitle,
  summary,
  icon,
  expanded,
  onToggle,
  headerRight,
  children,
  className = '',
  bodyClassName = '',
  compact = false,
}) => {
  const contentId = useId();

  return (
    <section
      id={id}
      className={`bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col ${className}`}
    >
      <div className={`${compact ? 'px-4 py-3' : 'px-5 py-4'} flex items-center justify-between gap-3`}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={contentId}
          className="flex-1 min-w-0 flex items-center justify-between gap-3 text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg -m-1.5 p-1.5 transition-colors hover:bg-slate-50/80"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              {icon && <span className="shrink-0 flex items-center">{icon}</span>}
              <h3 className="text-sm font-semibold text-slate-900 truncate group-hover:text-blue-700 transition-colors">
                {title}
              </h3>
            </div>
            {subtitle && (
              <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{subtitle}</p>
            )}
            {!expanded && summary && (
              <div className="text-xs text-slate-600 mt-1 truncate font-mono tabular-nums">
                {summary}
              </div>
            )}
          </div>

          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 group-hover:text-slate-900 shrink-0 whitespace-nowrap">
            <span className="hidden sm:inline">{expanded ? 'Comprimi' : 'Espandi'}</span>
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-150 ${
                expanded ? 'rotate-180' : 'rotate-0'
              }`}
              aria-hidden="true"
            />
          </span>
        </button>

        {headerRight && <div className="shrink-0 flex items-center gap-2">{headerRight}</div>}
      </div>

      {expanded && (
        <div
          id={contentId}
          className={`${
            compact ? 'px-4 pb-4 pt-3 gap-3' : 'px-5 pb-5 pt-4 gap-4'
          } border-t border-slate-100 flex flex-col ${bodyClassName}`}
        >
          {children}
        </div>
      )}
    </section>
  );
};
