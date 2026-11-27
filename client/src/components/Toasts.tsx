import { type ReactNode, createContext, useCallback, useContext, useState } from 'react';

type Kind = 'info' | 'error' | 'success';
type Push = (message: string, kind?: Kind) => void;

const Ctx = createContext<Push>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Array<{ id: number; message: string; kind: Kind }>>([]);
  const push = useCallback<Push>((message, kind = 'info') => {
    const id = Date.now() + Math.random();
    setItems((list) => [...list.filter((i) => i.message !== message), { id, message, kind }].slice(-4));
    setTimeout(() => setItems((list) => list.filter((i) => i.id !== id)), kind === 'error' ? 4500 : 3000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className={`toast toast-${i.kind}`}>
            {i.message}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
