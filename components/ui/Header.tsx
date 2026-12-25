'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import styles from '@/styles/Header.module.css';
import { NavigationItem, siteConfig } from '../../data/siteConfig';
import { useAuth } from '../providers/AuthProvider';
import ProductStatus from './ProductStatus';
import CommandPalette from './CommandPalette';
import { ComingSoonBadge } from './ComingSoonBadge';
import { comingSoonFor } from '@/lib/features/maturity';

type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'omnipost.theme';
const Header: React.FC = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  // Which dropdown the toggle button opened, and which one Escape dismissed while still hovered
  // or focused (WCAG 1.4.13: hover/focus content must be dismissible without moving the pointer).
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [dismissedDropdown, setDismissedDropdown] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const pathname = usePathname();
  const router = useRouter();
  const menuRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const { user, isAuthenticated, logout } = useAuth();

  const handleLogout = async () => {
    const leavingApp = await logout();
    if (!leavingApp) router.push('/');
  };

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  const toggleMenu = () => {
    setMenuOpen(!menuOpen);
  };

  const isNavItemActive = (item: NavigationItem): boolean => {
    if (pathname === item.path) return true;
    return item.children?.some(child => pathname === child.path) ?? false;
  };

  const toggleTheme = () => {
    const nextTheme = themeMode === 'dark' ? 'light' : 'dark';
    setThemeMode(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  };

  useEffect(() => {
    const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const preferredTheme =
      storedTheme === 'dark' || storedTheme === 'light'
        ? storedTheme
        : window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';

    setThemeMode(preferredTheme);
    document.documentElement.dataset.theme = preferredTheme;
  }, []);

  // The header persists across dashboard pages, so a menu opened by its toggle would otherwise
  // stay open after following one of its links.
  useEffect(() => {
    setOpenDropdown(null);
    setDismissedDropdown(null);
  }, [pathname]);

  // On narrow screens the per-item toggle is hidden, so reopening the navigation is the only
  // chance to bring back a submenu that Escape dismissed.
  useEffect(() => {
    if (menuOpen) setDismissedDropdown(null);
  }, [menuOpen]);

  // Handle escape key to close menu
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && menuOpen) {
        closeMenu();
      }
    };

    if (menuOpen) {
      document.addEventListener('keydown', handleKeyDown);
      // Focus the first link in the menu when opened
      const firstLink = menuRef.current?.querySelector('a');
      firstLink?.focus();
    }

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen, closeMenu]);

  // Get navigation items (already validated by siteConfig)
  const navigationItems = siteConfig.navigation;

  return (
    <>
      <header className={styles.header}>
        <div className={styles.headerContainer}>
          <div className={styles.logoContainer}>
            <Link href="/" className={styles.logoLink}>
              <span className={styles.logoBadge} aria-hidden="true">
                ◈
              </span>
              <span className={styles.logoText}>{siteConfig.siteName || 'Site'}</span>
            </Link>
          </div>

          <button
            ref={menuButtonRef}
            type="button"
            className={styles.mobileMenuButton}
            onClick={toggleMenu}
            aria-label="Toggle menu"
            aria-expanded={menuOpen}
            aria-controls="main-navigation"
          >
            <span className={styles.menuIcon}></span>
            <span className={styles.menuIcon}></span>
            <span className={styles.menuIcon}></span>
          </button>

          <nav
            ref={menuRef}
            id="main-navigation"
            aria-label="Main navigation"
            className={`${styles.navigation} ${menuOpen ? styles.menuOpen : ''}`}
          >
            <ul className={styles.navList}>
              {navigationItems.map(item => (
                <li
                  key={`nav-${item.path}`}
                  className={`${styles.navItem} ${item.children ? styles.hasDropdown : ''} ${
                    openDropdown === item.path ? styles.dropdownOpen : ''
                  } ${dismissedDropdown === item.path ? styles.dropdownDismissed : ''}`}
                  // Only this item's own dismissal: another item losing the pointer must not
                  // reopen a menu that Escape closed while it still holds focus.
                  onMouseLeave={() =>
                    setDismissedDropdown(prev => (prev === item.path ? null : prev))
                  }
                  onBlur={event => {
                    // Keyboard users who tab away and back must get the menu again.
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setDismissedDropdown(prev => (prev === item.path ? null : prev));
                      // A menu opened with its toggle must not stay over the page once focus
                      // has moved on.
                      setOpenDropdown(prev => (prev === item.path ? null : prev));
                    }
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Escape' && item.children) {
                      setOpenDropdown(null);
                      setDismissedDropdown(item.path);
                      event.currentTarget
                        .querySelector<HTMLButtonElement>(`.${styles.dropdownToggle}`)
                        ?.focus();
                    }
                  }}
                >
                  {item.children ? (
                    <>
                      <Link
                        href={item.path}
                        className={`${styles.navLink} ${styles.dropdownTrigger} ${
                          isNavItemActive(item) ? styles.activeLink : ''
                        }`}
                        aria-current={pathname === item.path ? 'page' : undefined}
                        onClick={() => setMenuOpen(false)}
                      >
                        {item.name}
                      </Link>
                      <button
                        type="button"
                        className={styles.dropdownToggle}
                        aria-expanded={openDropdown === item.path}
                        aria-controls={`dropdown-${item.name}`}
                        aria-label={`${item.name} menu`}
                        onClick={() => {
                          // Closing also dismisses, so hover or focus-within cannot keep the menu
                          // showing while aria-expanded says it is closed.
                          const closing = openDropdown === item.path;
                          setOpenDropdown(closing ? null : item.path);
                          setDismissedDropdown(closing ? item.path : null);
                        }}
                      >
                        <svg
                          className={styles.dropdownChevron}
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="3"
                          aria-hidden="true"
                        >
                          <path d="M6 9l6 6 6-6" />
                        </svg>
                      </button>
                      <ul
                        id={`dropdown-${item.name}`}
                        className={styles.dropdownMenu}
                        aria-label={`${item.name} navigation`}
                      >
                        {item.children.map(child => (
                          <li key={`nav-${item.path}-${child.path}`}>
                            <Link
                              href={child.path}
                              className={`${styles.dropdownLink} ${
                                pathname === child.path ? styles.activeDropdownLink : ''
                              }`}
                              aria-current={pathname === child.path ? 'page' : undefined}
                              onClick={() => setMenuOpen(false)}
                            >
                              {child.name}
                              {comingSoonFor(child.path) && (
                                <ComingSoonBadge className={styles.comingSoon} />
                              )}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <Link
                      href={item.path}
                      className={`${styles.navLink} ${pathname === item.path ? styles.activeLink : ''}`}
                      aria-current={pathname === item.path ? 'page' : undefined}
                      onClick={() => setMenuOpen(false)}
                    >
                      {item.name}
                      {comingSoonFor(item.path) && (
                        <ComingSoonBadge className={styles.comingSoon} />
                      )}
                    </Link>
                  )}
                </li>
              ))}
              <li className={`${styles.navItem} ${styles.utilityGroup}`}>
                <button
                  type="button"
                  className={styles.iconToggleButton}
                  onClick={() => {
                    window.dispatchEvent(
                      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })
                    );
                  }}
                  aria-label="Search and command palette"
                  title="Command Palette (Cmd+K)"
                >
                  <span aria-hidden="true">🔍</span>
                  <span
                    style={{
                      fontSize: '0.75rem',
                      opacity: 0.75,
                      fontFamily: 'var(--font-family-mono)',
                    }}
                  >
                    ⌘K
                  </span>
                </button>
                {isAuthenticated && <ProductStatus variant="header" />}
                <button
                  type="button"
                  className={styles.iconToggleButton}
                  onClick={toggleTheme}
                  aria-label={`Switch to ${themeMode === 'dark' ? 'light' : 'dark'} mode`}
                  title={`Switch to ${themeMode === 'dark' ? 'light' : 'dark'} mode`}
                >
                  {themeMode === 'dark' ? 'Light' : 'Dark'}
                </button>
                {isAuthenticated ? (
                  <button type="button" onClick={handleLogout} className={styles.authButton}>
                    Logout{' '}
                    <span className={styles.accountName} title={user?.email ?? user?.username}>
                      ({user?.email ?? user?.username})
                    </span>
                  </button>
                ) : (
                  <Link
                    href="/login"
                    className={`${styles.navLink} ${styles.loginLink}`}
                    onClick={() => setMenuOpen(false)}
                  >
                    Login
                  </Link>
                )}
              </li>
            </ul>
          </nav>
        </div>
      </header>
      <CommandPalette />
    </>
  );
};

export default Header;
