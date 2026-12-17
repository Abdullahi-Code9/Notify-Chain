import { useState, useRef, useCallback, useEffect, type KeyboardEvent } from 'react';

import { EventExplorerPage } from './pages/EventExplorerPage';
import { NotificationTimelineView } from './components/NotificationTimelineView';
import { ActivityFeed } from './components/ActivityFeed';
import { UserActivityTimeline } from './components/UserActivityTimeline';
import { RetryStatisticsPanel } from './components/RetryStatisticsPanel';
import { WebhookDashboardPage } from './pages/WebhookDashboardPage';
import { ExportHistoryPage } from './pages/ExportHistoryPage';
import { NotificationSearchPage } from './pages/NotificationSearchPage';
import { NotificationPreferencesPage } from './pages/NotificationPreferencesPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { ChannelDetailsPage } from './pages/ChannelDetailsPage';
import { RpcBenchmarkPage } from './pages/RpcBenchmarkPage';
import { NotificationDestinationsPage } from './pages/NotificationDestinationsPage';
import { ContractDetailPage } from './pages/ContractDetailPage';
import { AuditHistoryPage } from './pages/AuditHistoryPage';
import { AdminRouteGuard } from './components/AdminRouteGuard';
import { TransactionTracePage } from './pages/TransactionTracePage';

import { ThemeToggle } from './components/ThemeToggle';
import {
  MobileNavDrawer,
  NAV_ITEMS,
  PANEL_TABS,
  resolveTabFromHash,
  type Tab,
} from './components/MobileNavDrawer';
import { CommandPalette } from './components/CommandPalette';
import { TimezoneSelector } from './components/TimezoneSelector';
import { MobileNavDrawer, NAV_ITEMS, type Tab } from './components/MobileNavDrawer';
import { ToastProvider } from './context/ToastContext';
import { useTheme } from './hooks/useTheme';
import { useIsMobileNav } from './hooks/useMediaQuery';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { KeyboardShortcutsHelp } from './components/KeyboardShortcutsHelp';
import { SyncStatus } from './components/SyncStatus';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DashboardLayout } from './layouts/DashboardLayout';
import { EmptyState } from './components/EmptyState';
import { EventDetailPage } from './pages/EventDetailPage';

export function App() {
  const [tab, setTab] = useState<Tab>(() => {
    const resolved = resolveTabFromHash(window.location.hash.slice(1));
    return resolved ?? 'explorer';
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  const isMobileNav = useIsMobileNav();
  const { theme, toggleTheme } = useTheme();

  const tabListRef = useRef<HTMLDivElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  // Keyboard shortcuts
  const handleToggleHelp = useCallback(() => {
    setHelpOpen((prev) => !prev);
  }, []);

  const handleCloseHelp = useCallback(() => {
    setHelpOpen(false);
  }, []);

  const handleOpenCommandPalette = useCallback(() => {
    setCommandPaletteOpen(true);
  }, []);

  const handleCloseCommandPalette = useCallback(() => {
    setCommandPaletteOpen(false);
  }, []);

  useKeyboardShortcuts({
    activeTab: tab,
    onTabChange: setTab,
    onToggleTheme: toggleTheme,
    onOpenCommandPalette: handleOpenCommandPalette,
    helpOpen,
    onToggleHelp: handleToggleHelp,
    onCloseHelp: handleCloseHelp,
  });

  // Keyboard navigation inside the tab list
  const handleTabKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(
      tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
    );

    if (tabs.length === 0) return;

    const current = tabs.findIndex((element) => element === document.activeElement);

    if (current === -1) return;

    let next = current;

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      next = (current + 1) % tabs.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      next = (current - 1 + tabs.length) % tabs.length;
    } else if (e.key === 'Home') {
      e.preventDefault();
      next = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      next = tabs.length - 1;
    }

    if (next !== current) {
      tabs[next]?.focus();

      const navItem = NAV_ITEMS.find((item) => item.id === tabs[next]?.id.replace('tab-', ''));

      if (navItem) {
        setTab(navItem.id);
      }
    }
  }, []);

  const handleDrawerOpen = useCallback(() => {
    setDrawerOpen(true);
  }, []);

  const handleDrawerClose = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  // Keep the URL hash in sync with the active tab
  useEffect(() => {
    if (window.location.hash.slice(1) !== tab) {
      window.location.hash = tab;
    }
  }, [tab]);

  // Update the active tab when the URL hash changes
  useEffect(() => {
    const handleHashChange = () => {
      const resolved = resolveTabFromHash(window.location.hash.slice(1));
      if (resolved) {
        setTab(resolved);
      }
    };

    window.addEventListener('hashchange', handleHashChange);

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  // Close the mobile drawer when switching to desktop layout
  useEffect(() => {
    if (!isMobileNav && drawerOpen) {
      setDrawerOpen(false);
    }
  }, [isMobileNav, drawerOpen]);

  return (
    <ToastProvider>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <KeyboardShortcutsHelp isOpen={helpOpen} onClose={handleCloseHelp} />
      <KeyboardShortcutsHelp
        isOpen={helpOpen}
        onClose={handleCloseHelp}
      />
      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={handleCloseCommandPalette}
        onSelectTab={setTab}
        onToggleTheme={toggleTheme}
        onShowShortcuts={handleToggleHelp}
      />

      <DashboardLayout
        activeTab={tab}
        onSelectTab={setTab}
        drawerOpen={drawerOpen}
        onDrawerOpen={handleDrawerOpen}
        onDrawerClose={handleDrawerClose}
        tabListRef={tabListRef}
        hamburgerRef={hamburgerRef}
        onTabKeyDown={handleTabKeyDown}
        themeBar={
          <>
            <SyncStatus />
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <TimezoneSelector />
            <ThemeToggle
              theme={theme}
              onToggle={toggleTheme}
            />
          </>
        }
      >
        <main id="main-content" tabIndex={-1}>
          {PANEL_TABS.map((item) => (
            <div
              key={item.id}
              role="tabpanel"
              id={`panel-${item.id}`}
              aria-labelledby={`tab-${item.id}`}
              hidden={tab !== item.id}
              className="app__panel"
            >
              {tab === item.id && renderPanel(item.id)}
            </div>
          ))}
        </main>
      </DashboardLayout>

      <MobileNavDrawer
        isOpen={drawerOpen}
        onClose={handleDrawerClose}
        activeTab={tab}
        onSelectTab={(selectedTab) => {
          setTab(selectedTab);
          handleDrawerClose();
        }}
      />
    </ToastProvider>
  );
}

function renderPanel(tab: Tab) {
  switch (tab) {
    case 'explorer':
      return (
        <ErrorBoundary section="Event Explorer">
          <EventExplorerPage />
        </ErrorBoundary>
      );

    case 'timeline':
      return (
        <ErrorBoundary section="Delivery Timeline">
          <NotificationTimelineView />
        </ErrorBoundary>
      );

    case 'activity':
      return (
        <ErrorBoundary section="Activity Feed">
          <ActivityFeed />
        </ErrorBoundary>
      );

    case 'user-activity':
      return (
        <ErrorBoundary section="User Activity">
          <UserActivityTimeline />
        </ErrorBoundary>
      );

    case 'retry-stats':
      return (
        <ErrorBoundary section="Retry Statistics">
          <RetryStatisticsPanel />
        </ErrorBoundary>
      );

    case 'webhooks':
      return (
        <ErrorBoundary section="Webhook Performance">
          <WebhookDashboardPage />
        </ErrorBoundary>
      );

    case 'export-history':
      return (
        <ErrorBoundary section="Export History">
          <ExportHistoryPage />
        </ErrorBoundary>
      );

    case 'search':
      return (
        <ErrorBoundary section="Notification Search">
          <NotificationSearchPage />
        </ErrorBoundary>
      );

    case 'preferences':
      return (
        <ErrorBoundary section="Notification Preferences">
          <NotificationPreferencesPage />
        </ErrorBoundary>
      );

    case 'templates':
      return (
        <ErrorBoundary section="Templates">
          <TemplatesPage />
        </ErrorBoundary>
      );

    case 'channels':
      return (
        <ErrorBoundary section="Channel Details">
          <ChannelDetailsPage />
        </ErrorBoundary>
      );

    case 'destinations':
      return (
        <ErrorBoundary section="Notification Destinations">
          <NotificationDestinationsPage />
        </ErrorBoundary>
      );

    case 'rpc-benchmark':
      return (
        <ErrorBoundary section="RPC Benchmark">
          <RpcBenchmarkPage />
        </ErrorBoundary>
      );

    case 'transaction-trace':
      return (
        <ErrorBoundary section="Transaction Trace">
          <TransactionTracePage />
        </ErrorBoundary>
      );

    case 'contract-detail': {
      const hash = window.location.hash.slice(1);
      const params = new URLSearchParams(hash.split('?')[1] || '');
      const contractAddress = params.get('address');

      if (!contractAddress) {
        return (
          <ErrorBoundary section="Contract Details">
            <EmptyState
              icon="📄"
              title="Contract address required"
              message="Please provide a contract address to view its details."
              action={{
                label: 'Go to Event Explorer',
                onClick: () => {
                  window.location.hash = 'explorer';
                },
              }}
            />
          </ErrorBoundary>
        );
      }

      return (
        <ErrorBoundary section="Contract Details">
          <ContractDetailPage contractAddress={contractAddress} />
        </ErrorBoundary>
      );
    }

    case 'event-detail': {
      const hash = window.location.hash.slice(1);
      const params = new URLSearchParams(hash.split('?')[1] || '');
      const eventId = params.get('eventId');

      if (!eventId) {
        return (
          <ErrorBoundary section="Event Details">
            <EmptyState
              icon="🔎"
              title="Event identifier required"
              message="Please provide an event identifier to view its details."
              action={{
                label: 'Go to Event Explorer',
                onClick: () => {
                  window.location.hash = 'explorer';
                },
              }}
            />
          </ErrorBoundary>
        );
      }

      return (
        <ErrorBoundary section="Event Details">
          <EventDetailPage eventId={eventId} />
        </ErrorBoundary>
      );
    }

    default:
      return null;
  }
}
