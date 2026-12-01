/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// Small inline icons for the plan UI (crisp at any size, follow currentColor).

export function SparkleIcon({ size = 14, className = '' }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path d="M10 1.6c.29 0 .54.2.61.48l.92 3.66a2.9 2.9 0 0 0 2.11 2.11l3.66.92a.63.63 0 0 1 0 1.22l-3.66.92a2.9 2.9 0 0 0-2.11 2.11l-.92 3.66a.63.63 0 0 1-1.22 0l-.92-3.66a2.9 2.9 0 0 0-2.11-2.11l-3.66-.92a.63.63 0 0 1 0-1.22l3.66-.92A2.9 2.9 0 0 0 8.47 5.74l.92-3.66c.07-.28.32-.48.61-.48Z" />
      <path d="M16.2 1.9c.12 0 .22.08.25.19l.2.8c.07.29.3.52.59.59l.8.2a.26.26 0 0 1 0 .5l-.8.2a.81.81 0 0 0-.59.59l-.2.8a.26.26 0 0 1-.5 0l-.2-.8a.81.81 0 0 0-.59-.59l-.8-.2a.26.26 0 0 1 0-.5l.8-.2a.81.81 0 0 0 .59-.59l.2-.8a.26.26 0 0 1 .25-.19Z" opacity=".55" />
    </svg>
  );
}

export function CheckIcon({ size = 14, className = '' }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 8.4 6.6 11.5 12.5 4.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ArrowRightIcon({ size = 16, className = '' }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8h9.5M8.8 4.2 12.6 8l-3.8 3.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
