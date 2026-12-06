import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Icon } from './icons.jsx';

const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const toast = useCallback((msg, kind = '') => {
    const id = Math.random();
    setList(l => [...l, { id, msg, kind }]);
    setTimeout(() => setList(l => l.filter(t => t.id !== id)), kind === 'error' ? 4500 : 2600);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{list.map(t => <div key={t.id} className={'toast ' + t.kind}>{t.msg}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Wraps an async action: shows errors as a toast and tracks a busy flag. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, okMsg) => {
    setBusy(true);
    try { const r = await fn(); if (okMsg) toast(okMsg, 'ok'); return r; }
    catch (e) { toast(e.message, 'error'); return undefined; }
    finally { setBusy(false); }
  }, [toast]);
  return [run, busy];
}

export function Modal({ title, onClose, children, width = 460 }) {
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="ov" onMouseDown={e => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" style={{ maxWidth: width }} role="dialog" aria-modal="true" aria-label={title}>
        {title && <div className="mh"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button></div>}
        <div className="mb">{children}</div>
      </div>
    </div>
  );
}

/** Small prompt modal used for reasons, notes, etc. */
export function Prompt({ title, label, placeholder, initial = '', required, onSubmit, onClose, okText = 'Save', type = 'text' }) {
  const [v, setV] = useState(initial);
  return (
    <Modal title={title} onClose={onClose} width={420}>
      <form onSubmit={e => { e.preventDefault(); if (required && !v.trim()) return; onSubmit(v); }}>
        <label className="f"><span>{label}</span><input autoFocus type={type} value={v} placeholder={placeholder} onChange={e => setV(e.target.value)} /></label>
        <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn pri" disabled={required && !v.trim()}>{okText}</button>
        </div>
      </form>
    </Modal>
  );
}

export function Confirm({ title, message, okText = 'Yes', danger, onOk, onClose }) {
  return (
    <Modal title={title} onClose={onClose} width={400}>
      <p style={{ color: 'var(--ink2)', lineHeight: 1.5 }}>{message}</p>
      <div className="row" style={{ marginTop: 18, justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className={'btn ' + (danger ? 'dark' : 'pri')} onClick={onOk}>{okText}</button>
      </div>
    </Modal>
  );
}

export const Spinner = () => <div className="spin" aria-label="Loading" />;
export const Veg = ({ veg }) => <span className={veg ? 'veg' : 'nonveg'} title={veg ? 'Veg' : 'Non-veg'} />;
