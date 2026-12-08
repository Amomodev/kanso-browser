import React, { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { FindState } from '../../shared/types';

interface FindBarProps {
  findState: FindState;
  focusTrigger: number;
}

export const FindBar: React.FC<FindBarProps> = ({ findState, focusTrigger }) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (findState.open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [findState.open, focusTrigger]);

  if (!findState.open) return null;

  return (
    <div className="find-bar">
      <input
        ref={inputRef}
        className="find-input"
        value={findState.query}
        placeholder="Find in page..."
        onChange={(e) => void window.kanso.findInPage(e.target.value, true, false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (findState.query) {
              void window.kanso.findInPage(findState.query, !e.shiftKey, true);
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            void window.kanso.closeFind();
          }
        }}
      />
      <span className="find-count">
        {findState.query
          ? `${findState.activeMatchOrdinal}/${findState.matches}`
          : '0/0'}
      </span>
      <button
        className="icon-btn"
        title="Previous match (Shift+Enter)"
        onClick={() =>
          findState.query && void window.kanso.findInPage(findState.query, false, true)
        }
      >
        <ChevronUp size={15} />
      </button>
      <button
        className="icon-btn"
        title="Next match (Enter)"
        onClick={() =>
          findState.query && void window.kanso.findInPage(findState.query, true, true)
        }
      >
        <ChevronDown size={15} />
      </button>
      <button
        className="icon-btn"
        style={{ marginLeft: 'auto' }}
        title="Close (Esc)"
        onClick={() => void window.kanso.closeFind()}
      >
        <X size={15} />
      </button>
    </div>
  );
};
