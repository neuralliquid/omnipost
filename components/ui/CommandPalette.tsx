'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import styles from '@/styles/CommandPalette.module.css';
import { Dialog } from './Dialog';

interface CommandItem {
  id: string;
  category: 'Navigation' | 'Actions' | 'Tools';
  title: string;
  subtext?: string;
  icon?: string;
  shortcut?: string;
  action: () => void;
}

export const CommandPalette: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  // Define commands
  const commands: CommandItem[] = useMemo(() => {
    return [
      // Navigation
      {
        id: 'nav-dashboard',
        category: 'Navigation',
        title: 'Dashboard',
        subtext: 'Performance intelligence & overview',
        icon: '📊',
        shortcut: 'G D',
        action: () => router.push('/dashboard'),
      },
      {
        id: 'nav-campaigns',
        category: 'Navigation',
        title: 'Campaigns',
        subtext: 'Multi-platform distribution & scheduling',
        icon: '🚀',
        shortcut: 'G C',
        action: () => router.push('/campaigns'),
      },
      {
        id: 'nav-content',
        category: 'Navigation',
        title: 'Content Series',
        subtext: 'Topic series and adaptation pipeline',
        icon: '📝',
        shortcut: 'G S',
        action: () => router.push('/series'),
      },
      {
        id: 'nav-creative',
        category: 'Navigation',
        title: 'Creative Studio',
        subtext: 'Template-driven flyer & asset composer',
        icon: '🎨',
        shortcut: 'G A',
        action: () => router.push('/campaigns/camp-coiltrace-q3/creative'),
      },
      {
        id: 'nav-platforms',
        category: 'Navigation',
        title: 'Platform Settings',
        subtext: 'X, Pinterest, LinkedIn connections',
        icon: '⚙️',
        shortcut: 'G P',
        action: () => router.push('/settings/platforms'),
      },
      {
        id: 'nav-tasks',
        category: 'Navigation',
        title: 'Tasks & Schedulers',
        subtext: 'Automated queue jobs & background tasks',
        icon: '⏱️',
        action: () => router.push('/tasks'),
      },

      // Actions
      {
        id: 'action-new-campaign',
        category: 'Actions',
        title: 'Create New Campaign',
        subtext: 'Initialize multi-platform content campaign',
        icon: '✨',
        action: () => router.push('/campaigns'),
      },
      {
        id: 'action-toggle-theme',
        category: 'Actions',
        title: 'Toggle Dark / Light Theme',
        subtext: 'Switch global visual mode',
        icon: '🌓',
        shortcut: 'Shift+T',
        action: () => {
          const current = document.documentElement.dataset.theme;
          const next = current === 'dark' ? 'light' : 'dark';
          document.documentElement.dataset.theme = next;
          localStorage.setItem('omnipost.theme', next);
        },
      },
      {
        id: 'action-open-pilot',
        category: 'Actions',
        title: 'Run CoilTrace Governed Pilot',
        subtext: 'Validate full authoring -> Mill render pipeline',
        icon: '🛡️',
        action: () => router.push('/campaigns/camp-coiltrace-q3/creative'),
      },

      // Tools
      {
        id: 'tool-audit',
        category: 'Tools',
        title: 'Audit & Provenance Proofs',
        subtext: 'Inspect immutable cryptographic ledger',
        icon: '🔒',
        action: () => router.push('/dashboard'),
      },
    ];
  }, [router]);

  // Filter commands
  const filteredCommands = useMemo(() => {
    if (!query.trim()) return commands;
    const lower = query.toLowerCase();
    return commands.filter(
      cmd =>
        cmd.title.toLowerCase().includes(lower) ||
        cmd.subtext?.toLowerCase().includes(lower) ||
        cmd.category.toLowerCase().includes(lower)
    );
  }, [commands, query]);

  // Keyboard shortcut listener for Cmd+K / Ctrl+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // The dialog focuses the input on open (it is the first focusable control) and restores focus to
  // the opener on close, so only the list state needs resetting here.
  useEffect(() => {
    if (isOpen) {
      setSelectedIndex(0);
    } else {
      setQuery('');
    }
  }, [isOpen]);

  // Arrow keys move the selection while focus stays in the input, so the browser does not scroll the
  // selected command into view by itself.
  const selectedId = filteredCommands[selectedIndex]?.id;
  useEffect(() => {
    if (!isOpen || !selectedId) return;
    document.getElementById(`command-option-${selectedId}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen, selectedId]);

  const handleSelect = (cmd: CommandItem) => {
    cmd.action();
    setIsOpen(false);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev + 1) % Math.max(1, filteredCommands.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(
        prev => (prev - 1 + filteredCommands.length) % Math.max(1, filteredCommands.length)
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredCommands[selectedIndex]) {
        handleSelect(filteredCommands[selectedIndex]);
      }
    }
  };

  return (
    <Dialog open={isOpen} title="Command palette" onClose={() => setIsOpen(false)} bare>
      {isOpen && (
        <div className={styles.modal}>
          <div className={styles.inputWrapper}>
            <svg
              className={styles.searchIcon}
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
            <input
              ref={inputRef}
              className={styles.input}
              role="combobox"
              aria-label="Search commands"
              aria-expanded={filteredCommands.length > 0}
              aria-controls="command-palette-results"
              aria-autocomplete="list"
              aria-activedescendant={
                filteredCommands[selectedIndex]
                  ? `command-option-${filteredCommands[selectedIndex].id}`
                  : undefined
              }
              placeholder="Type a command or search..."
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={handleInputKeyDown}
            />
            <span className={styles.shortcutHint}>ESC</span>
          </div>

          <p role="status" className={filteredCommands.length === 0 ? styles.noResults : 'sr-only'}>
            {filteredCommands.length === 0
              ? `No commands matching "${query}"`
              : `${filteredCommands.length} ${filteredCommands.length === 1 ? 'command' : 'commands'}`}
          </p>

          <ul
            id="command-palette-results"
            className={styles.resultsList}
            role="listbox"
            aria-label="Commands"
            hidden={filteredCommands.length === 0}
          >
            {filteredCommands.map((cmd, idx) => (
              <li
                key={cmd.id}
                id={`command-option-${cmd.id}`}
                role="option"
                aria-selected={idx === selectedIndex}
                className={`${styles.resultItem} ${idx === selectedIndex ? styles.activeItem : ''}`}
                onClick={() => handleSelect(cmd)}
                onMouseEnter={() => setSelectedIndex(idx)}
              >
                <div className={styles.resultLeft}>
                  <span className={styles.itemIcon} aria-hidden="true">
                    {cmd.icon}
                  </span>
                  <div>
                    <span>{cmd.title}</span>
                    {cmd.subtext && <span className={styles.itemSubtext}>— {cmd.subtext}</span>}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className={styles.footer}>
            <span>OmniPost Studio Command Hub</span>
            <div className={styles.footerShortcuts}>
              <span>↑↓ to navigate</span>
              <span>↵ to select</span>
              <span>esc to dismiss</span>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
};
export default CommandPalette;
