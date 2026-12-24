'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from '@/styles/ScrollingHeader.module.css';
import { siteConfig, NavigationItem } from '../../data/siteConfig';

interface ScrollingHeaderProps {
  transparent?: boolean;
}

const ScrollingHeader: React.FC<ScrollingHeaderProps> = ({ transparent = false }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [progress, setProgress] = useState(0);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const lastScrollYRef = useRef(0);
  const menuRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const dropdownTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // True while the mouse is over an item with a submenu.
  const hoveredRef = useRef(false);
  const pathname = usePathname();

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setOpenDropdown(null);
    menuButtonRef.current?.focus();
  }, []);

  // Stable scroll handler using ref instead of state dependency
  const handleScroll = useCallback(() => {
    const currentScrollY = window.scrollY;
    const scrollThreshold = 50;
    const lastScrollY = lastScrollYRef.current;

    // Determine if header should be visible based on scroll direction
    if (currentScrollY > lastScrollY && currentScrollY > 100) {
      // Scrolling down and past threshold - hide header
      setHidden(true);
    } else {
      // Scrolling up - show header
      setHidden(false);
    }

    // Determine if header should have background
    setScrolled(currentScrollY > scrollThreshold);

    // Calculate progress safely
    const scrollHeight = document.documentElement?.scrollHeight ?? 0;
    const clientHeight = window.innerHeight ?? 0;
    const maxScroll = scrollHeight - clientHeight;
    const newProgress = maxScroll > 0 ? Math.min(currentScrollY / maxScroll, 1) : 0;
    setProgress(newProgress);

    lastScrollYRef.current = currentScrollY;
  }, []);

  useEffect(() => {
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [handleScroll]);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (dropdownTimeoutRef.current) {
        clearTimeout(dropdownTimeoutRef.current);
      }
    };
  }, []);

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

  // Close mobile menu when route changes
  useEffect(() => {
    setMenuOpen(false);
    setOpenDropdown(null);
  }, [pathname]);

  // Escape closes an open submenu, also when only the pointer opened it (WCAG 1.4.13). Focus goes
  // back to its button if it was inside, so it is not lost with the hidden links.
  useEffect(() => {
    // With the mobile menu open, Escape closes all of it (above).
    if (!openDropdown || menuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const item = document.activeElement?.closest('[data-nav-dropdown]');
      setOpenDropdown(null);
      item?.querySelector('button')?.focus();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [openDropdown, menuOpen]);

  // Only a mouse opens a submenu by hovering, with a delay on leaving for better UX. Touch and
  // keyboard use the button, which would otherwise be opened by the touch and closed by its click.
  const handleDropdownEnter = (event: React.PointerEvent, name: string) => {
    if (event.pointerType !== 'mouse') return;
    hoveredRef.current = true;
    if (dropdownTimeoutRef.current) {
      clearTimeout(dropdownTimeoutRef.current);
    }
    setOpenDropdown(name);
  };

  const handleDropdownLeave = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    hoveredRef.current = false;
    dropdownTimeoutRef.current = setTimeout(() => {
      setOpenDropdown(null);
    }, 150);
  };

  // The submenu button. While the mouse is over the item its submenu is already open, so a click
  // there keeps it open instead of closing it under the pointer.
  const toggleDropdown = (name: string) => {
    setOpenDropdown(prev => (prev === name && !hoveredRef.current ? null : name));
  };

  // Check if a nav item or its children is active
  const isNavItemActive = (item: NavigationItem): boolean => {
    if (pathname === item.path) return true;
    if (item.children) {
      return item.children.some(child => pathname === child.path);
    }
    return false;
  };

  // Prevent body scroll when mobile menu is open
  useEffect(() => {
    if (menuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  const toggleMenu = () => {
    setMenuOpen(!menuOpen);
  };

  const navigationItems = siteConfig.navigation;

  const headerClasses = [
    styles.header,
    scrolled ? styles.scrolled : '',
    hidden ? styles.hidden : '',
    transparent && !scrolled ? styles.transparent : '',
    menuOpen ? styles.menuActive : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <header className={headerClasses}>
        <div className={styles.headerContainer}>
          <div className={styles.logoContainer}>
            <Link href="/" className={styles.logoLink}>
              <span className={styles.logoIcon} aria-hidden="true">
                O
              </span>
              <span className={styles.logoText}>{siteConfig.siteName || 'OmniPost'}</span>
            </Link>
          </div>

          <button
            ref={menuButtonRef}
            type="button"
            className={`${styles.mobileMenuButton} ${menuOpen ? styles.active : ''}`}
            onClick={toggleMenu}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="scrolling-header-navigation"
          >
            <span className={styles.menuIcon}></span>
            <span className={styles.menuIcon}></span>
            <span className={styles.menuIcon}></span>
          </button>

          <nav
            ref={menuRef}
            id="scrolling-header-navigation"
            aria-label="Main navigation"
            className={`${styles.navigation} ${menuOpen ? styles.menuOpen : ''}`}
          >
            <ul className={styles.navList}>
              {navigationItems.map(item => (
                <li
                  key={`nav-${item.path}`}
                  className={`${styles.navItem} ${item.children ? styles.hasDropdown : ''}`}
                  data-nav-dropdown={item.children ? '' : undefined}
                  onPointerEnter={event => item.children && handleDropdownEnter(event, item.name)}
                  onPointerLeave={event => item.children && handleDropdownLeave(event)}
                  onBlur={event => {
                    // Tabbing past the last link must not leave the submenu open over the page.
                    if (
                      !hoveredRef.current &&
                      !event.currentTarget.contains(event.relatedTarget as Node | null)
                    ) {
                      setOpenDropdown(prev => (prev === item.name ? null : prev));
                    }
                  }}
                >
                  {item.children ? (
                    <>
                      {/* Opens the submenu, on wide and narrow screens alike */}
                      <button
                        type="button"
                        className={`${styles.navLink} ${styles.dropdownTrigger} ${isNavItemActive(item) ? styles.activeLink : ''}`}
                        aria-expanded={openDropdown === item.name}
                        onClick={() => toggleDropdown(item.name)}
                      >
                        {item.name}
                        <svg
                          className={`${styles.dropdownIcon} ${openDropdown === item.name ? styles.rotated : ''}`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          aria-hidden="true"
                        >
                          <path d="M6 9l6 6 6-6" />
                        </svg>
                        {isNavItemActive(item) && <span className={styles.activeIndicator}></span>}
                      </button>

                      {/* Desktop dropdown menu */}
                      <ul
                        className={`${styles.dropdownMenu} ${openDropdown === item.name ? styles.dropdownOpen : ''}`}
                      >
                        {item.children.map(child => (
                          <li key={`dropdown-${child.path}`}>
                            <Link
                              href={child.path}
                              className={`${styles.dropdownLink} ${pathname === child.path ? styles.activeDropdownLink : ''}`}
                              aria-current={pathname === child.path ? 'page' : undefined}
                              onClick={() => {
                                setMenuOpen(false);
                                setOpenDropdown(null);
                              }}
                            >
                              {child.name}
                            </Link>
                          </li>
                        ))}
                      </ul>

                      {/* Mobile expanded submenu */}
                      <ul
                        className={`${styles.mobileSubmenu} ${openDropdown === item.name ? styles.mobileSubmenuOpen : ''}`}
                      >
                        {item.children.map(child => (
                          <li key={`mobile-${child.path}`}>
                            <Link
                              href={child.path}
                              className={`${styles.mobileSubmenuLink} ${pathname === child.path ? styles.activeDropdownLink : ''}`}
                              aria-current={pathname === child.path ? 'page' : undefined}
                              onClick={() => setMenuOpen(false)}
                            >
                              {child.name}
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
                      {pathname === item.path && <span className={styles.activeIndicator}></span>}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </div>

        {/* Progress bar on scroll */}
        <div
          className={styles.progressBar}
          style={{
            transform: `scaleX(${progress})`,
          }}
        />
      </header>

      {/* Spacer to prevent content jump */}
      <div className={styles.headerSpacer} />

      {/* Mobile menu overlay */}
      {menuOpen && (
        <button
          type="button"
          className={styles.overlay}
          onClick={() => setMenuOpen(false)}
          aria-label="Close menu"
        />
      )}
    </>
  );
};

export default ScrollingHeader;
