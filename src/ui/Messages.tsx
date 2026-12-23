import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useEffect } from 'react';
import { Dialog } from './Dialog';
import { useUi } from './uiStore';

export function Messages() {
  const { report, notice, alert, set } = useUi();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => set({ notice: null }), 4000);
    return () => clearTimeout(timer);
  }, [notice, set]);

  return (
    <>
      <div className="toasts">
        {alert && (
          <div className="toast glass" role="alert">
            <CircleAlert className="warn" />
            <span>{alert}</span>
            <button className="ib small" aria-label="Dismiss" title="Dismiss" onClick={() => set({ alert: null })}>
              <X />
            </button>
          </div>
        )}
        <div role="status">{notice && <div className="toast glass"><CircleCheck className="good" />{notice}</div>}</div>
      </div>
      {report && (
        <Dialog title={report.title} onClose={() => set({ report: null })}>
          <p>{report.intro}</p>
          {report.errors.length > 0 && (
            <>
              <h3>Problems to fix</h3>
              <ul>{report.errors.map((text, i) => <li key={i}>{text}</li>)}</ul>
            </>
          )}
          {report.warnings.length > 0 && (
            <>
              <h3>Warnings</h3>
              <ul>{report.warnings.map((text, i) => <li key={i}>{text}</li>)}</ul>
            </>
          )}
          <div className="actions">
            <button className="btn primary" autoFocus onClick={() => set({ report: null })}>Close</button>
          </div>
        </Dialog>
      )}
    </>
  );
}
