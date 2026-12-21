'use client';

import { HadramoutBrand } from '@/components/HadramoutBrand';

import { useCallback, useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Ticket,
  LogOut,
  Menu,
  X,
  User,
  Wifi,
  LifeBuoy,
  Clock,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { agentChannel, agentExpired, bindAgentSession, clearAgentSession } from '@/lib/api/agent-session';
import { apiAgent } from '@/lib/api/client';
import AgentNotificationDropdown from '@/components/agent/NotificationDropdown';
import SidebarPushToggle from '@/components/push/SidebarPushToggle';
import { useTranslation } from '@/hooks/useTranslation';
import { ThemeSwitcher } from '@/components/ao';
import { CyberToastProvider, useToast } from '@/components/cyberpunk/CyberToast';
import { registerGlobalToast, registerGlobalConfirm } from '@/lib/sweetalert';
import { formatInTimeZone } from 'date-fns-tz';
import { getCurrentTimezone } from '@/lib/timezone';
import { ar as arabicLocale } from 'date-fns/locale';
import { useQueryClient } from '@tanstack/react-query';

/** Icon colours for menu items, cycled so each entry is easy to tell apart. */
const NAV_TONES = ['ao-tone-blue', 'ao-tone-emerald', 'ao-tone-violet', 'ao-tone-amber', 'ao-tone-sky', 'ao-tone-red'];

interface MenuItem {
  titleKey: string;
  icon: React.ReactNode;
  href: string;
}

const menuItems: MenuItem[] = [
  {
    titleKey: 'agent.portal.dashboard',
    icon: <LayoutDashboard className="w-4 h-4" />,
    href: '/agent/dashboard',
  },
  {
    titleKey: 'agent.portal.vouchers',
    icon: <Ticket className="w-4 h-4" />,
    href: '/agent/vouchers',
  },
  {
    titleKey: 'agent.portal.sessions',
    icon: <Wifi className="w-4 h-4" />,
    href: '/agent/sessions',
  },
  {
    titleKey: 'agent.portal.support',
    icon: <LifeBuoy className="w-4 h-4" />,
    href: '/agent/tickets',
  },
];

interface AgentData {
  id: string;
  name: string;
  phone: string;
  balance: number;
}

function AgentSidebar({ 
  agent,
  company,
  sidebarOpen, 
  setSidebarOpen,
  onLogout 
}: { 
  agent: AgentData | null;
  company: { name: string; logo: string | null };
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  onLogout: () => void;
}) {
  const pathname = usePathname();
  const { t } = useTranslation();

  return (
    <>
      {/* Mobile Overlay */}
      {sidebarOpen && (
        <div 
          className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={cn(
        'salfanet-portal-sidebar',
          'fixed top-0 left-0 h-dvh z-50 transition duration-300 ease-in-out',
        'w-64 bg-sidebar border-r border-sidebar-border',
        'shadow-[5px_0_20px_rgba(0,0,0,0.25)]',
        'flex flex-col safe-area-inset-left',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full',
        'lg:translate-x-0' // Always visible on desktop
      )}>
        {/* Logo */}
        <div className="flex-shrink-0 p-4 border-b border-sidebar-border bg-sidebar-accent/50">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {company.logo ? (
                <div className="w-12 h-12 rounded-lg bg-white/90 p-1 border border-brand-400/30 flex items-center justify-center overflow-hidden">
                  <Image unoptimized src={company.logo} alt={company.name || 'الشعار'} width={48} height={48} className="max-w-full max-h-full w-auto h-auto object-contain" />
                </div>
              ) : (
                <div className="w-12 h-12 rounded-lg bg-brand-500 flex items-center justify-center border border-brand-400/40">
                  <Ticket className="w-6 h-6 text-white" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="min-w-0 text-foreground"><HadramoutBrand companyName={company.name} compact /></div>
                <p className="text-xs text-muted-foreground">{t('agent.portal.subtitle')}</p>
              </div>
            </div>
            <button
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-2 hover:bg-sidebar-accent rounded-lg"
              aria-label="إغلاق القائمة"
            >
              <X className="w-4 h-4 text-sidebar-foreground/60" />
            </button>
          </div>
        </div>

        {/* Balance Card */}
        {agent && (
          <div className="flex-shrink-0 p-4">
            <div className="bg-sidebar-primary/15 rounded-xl p-3 border border-sidebar-primary/30">
              <p className="text-xs text-muted-foreground">{t('agent.portal.yourBalance')}</p>
              <p className="text-lg font-bold text-sidebar-primary">
                {`${Math.round(Number(agent.balance || 0) || 0).toLocaleString('en-US')} ر.ي`}
              </p>
            </div>
          </div>
        )}

        {/* Navigation */}
        <nav aria-label="التنقل الرئيسي" className="p-3 space-y-1 flex-1 min-h-0 overflow-y-auto">
          {menuItems.map((item, navIdx) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setSidebarOpen(false)}
              className={cn(
                'ao-focus flex items-center gap-3 min-h-11 px-2 py-1.5 text-[13.5px] font-medium rounded-xl transition-colors duration-150 group',
                pathname === item.href
                  ? 'ao-nav-active border border-transparent'
                  : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground border border-transparent',
              )}
            >
              <span className={cn(
                'h-8 w-8 rounded-lg transition-colors flex items-center justify-center',
                pathname === item.href 
                  ? 'bg-white/20 text-white' 
                  : cn('ao-tone-icon', NAV_TONES[navIdx % NAV_TONES.length])
              )}>
                {item.icon}
              </span>
              <span>{t(item.titleKey)}</span>
            </Link>
          ))}
        </nav>

        {/* Push Notification Toggle */}
        <div className="flex-shrink-0 px-3 pb-2">
          <SidebarPushToggle role="agent" />
        </div>

        {/* User Info & Logout */}
        <div className="flex-shrink-0 p-4 border-t border-sidebar-border">
          {agent && (
            <div className="mb-3">
              <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-sidebar-accent border border-sidebar-border">
                <div className="p-2 bg-brand-500 rounded-lg flex items-center justify-center">
                  <User className="w-4 h-4 text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-sidebar-foreground truncate">{agent.name}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{agent.phone}</p>
                </div>
              </div>
            </div>
          )}
          <button
            title="إنهاء جلسات الحساب على جميع الأجهزة"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-red-400 hover:text-white bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 rounded-xl transition duration-300"
          >
            <LogOut className="w-4 h-4" />
            <span>{t('agent.portal.logout')}</span>
          </button>
        </div>
      </aside>
    </>
  );
}

function AgentLayoutInner({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [agent, setAgent] = useState<AgentData | null>(null);
  const [company, setCompany] = useState<{ name: string; logo: string | null }>({ name: '', logo: null });
  const [_mounted, setMounted] = useState(false);
  const [now, setNow] = useState<Date | null>(null);
  const { t } = useTranslation();

  // Live clock
  useEffect(() => {
    setNow(new Date());
    const tick = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(tick);
  }, []);

  const isLoginPage = pathname === '/agent';
  const [retry, setRetry] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [logout, setLogout] = useState<'sending' | 'failed' | null>(null);

  const leavePortal = useCallback((notify = false) => {
    clearAgentSession(notify);
    setAgent(null);
    setLogout(null);
    queryClient.clear();
    router.replace('/agent');
  }, [queryClient, router]);

  useEffect(() => {
    // One-time cleanup for installations that used persistent bearer tokens.
    try {
      localStorage.removeItem('agentToken');
      localStorage.removeItem('agentData');
    } catch { /* Storage may be disabled. */ }
    if (isLoginPage) {
      clearAgentSession();
      setAgent(null);
      setLogout(null);
      return;
    }
    const expire = () => leavePortal();
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(agentChannel);
    if (channel) channel.onmessage = expire;
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setAgent(null);
        setRetry(n => n + 1);
      }
    };
    window.addEventListener(agentExpired, expire);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener(agentExpired, expire);
      window.removeEventListener('pageshow', restore);
      channel?.close();
    };
  }, [isLoginPage, leavePortal]);

  useEffect(() => {
    setMounted(true);
    
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setSidebarOpen(true);
      } else {
        setSidebarOpen(false);
      }
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (isLoginPage || logout) return;
    const controller = new AbortController();
    setLoadFailed(false);
    apiAgent<{ agent: AgentData; binding: string }>('/api/agent/dashboard?view=identity', { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (!data?.agent?.id || !bindAgentSession(data.binding)) return leavePortal();
        setAgent(data.agent);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      });
    return () => controller.abort();
  }, [isLoginPage, pathname, retry, leavePortal, logout]);

  useEffect(() => {
    fetch('/api/public/company')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.company?.name) setCompany({ name: data.company.name, logo: data.company.logo || null });
      })
      .catch(() => {});
  }, []);

  const handleLogout = async () => {
    setLogout('sending');
    try {
      const result = await apiAgent<{ success: boolean }>('/api/agent/logout', { method: 'POST' });
      if (!result.success) throw new Error();
      leavePortal(true);
    } catch {
      setLogout('failed');
    }
  };

  if (isLoginPage) return <>{children}</>;
  if (logout || !agent || loadFailed) {
    const failed = logout ? logout === 'failed' : loadFailed;
    return (
      <main dir="rtl" className="min-h-dvh grid place-content-center gap-4 p-6 text-center">
        <p role={failed ? 'alert' : 'status'}>
          {logout
            ? failed ? 'لم يؤكد الخادم تسجيل الخروج. أعد المحاولة عند عودة الاتصال.' : 'جارٍ تسجيل الخروج…'
            : failed ? 'تعذر التحقق من الجلسة.' : 'جارٍ التحقق من الجلسة…'}
        </p>
        {failed && <button className="rounded-lg bg-primary px-4 py-3 text-primary-foreground"
          onClick={logout ? handleLogout : () => setRetry(n => n + 1)}>إعادة المحاولة</button>}
      </main>
    );
  }

  // Desktop layout with sidebar
  return (
    <div data-role="agent" className="min-h-dvh overflow-x-hidden">

      {/* Desktop Sidebar - Hidden on mobile */}
      <div className="hidden lg:block">
        <AgentSidebar 
          agent={agent}
          company={company}
          sidebarOpen={true}
          setSidebarOpen={() => {}}
          onLogout={handleLogout}
        />
      </div>

      {/* Mobile Sidebar */}
      <div className="lg:hidden" aria-hidden={!sidebarOpen}>
        <AgentSidebar 
          agent={agent}
          company={company}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          onLogout={handleLogout}
        />
      </div>

      {/* Main Content Area */}
      <div className="lg:ml-64 min-h-dvh flex flex-col">
        {/* Desktop Header */}
        <header className="salfanet-portal-header hidden lg:block sticky top-0 z-20 bg-background/80 border-b border-border shadow-theme-sm">
          <div className="px-6 py-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-foreground">{t('agent.portal.welcome')}</h2>
              <p className="text-xs text-muted-foreground">{agent?.name || 'الموزع'}</p>
            </div>
            <div className="flex items-center gap-3">
              {/* Live datetime */}
              {now && (
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-card/50 border border-border text-muted-foreground">
                  <Clock className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                  <span className="text-xs tabular-nums">
                    {formatInTimeZone(now, getCurrentTimezone(), 'EEEE, d MMMM yyyy  HH:mm:ss', { locale: arabicLocale })}
                  </span>
                </div>
              )}
              {/* Theme Toggle */}
              <ThemeSwitcher />
              {agent && <AgentNotificationDropdown agentId={agent.id} />}
            </div>
          </div>
        </header>

        {/* Mobile Header */}
        <header className="salfanet-portal-header lg:hidden sticky top-0 z-20 bg-background/95 border-b border-border shadow-theme-sm safe-area-inset-top">
          <div className="px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setSidebarOpen(true)}
                className="p-2.5 hover:bg-card rounded-xl transition"
                aria-label="فتح القائمة"
              >
                <Menu className="w-5 h-5 text-foreground" />
              </button>
              <div>
                <h1 className="text-base font-bold text-foreground">{t('agent.portal.title')}</h1>
                <p className="text-[11px] text-muted-foreground">{agent?.name}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {/* Theme Toggle */}
              <ThemeSwitcher />
              {agent && <AgentNotificationDropdown agentId={agent.id} enableToasts={false} />}
              <button
                onClick={handleLogout}
                className="p-2 bg-card/50 hover:bg-card rounded-xl transition border border-border flex items-center justify-center"
                aria-label="تسجيل الخروج من جميع الأجهزة"
              >
                <LogOut className="w-4 h-4 text-foreground" />
              </button>
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 relative z-10 safe-area-inset-bottom">
          {children}
        </main>
      </div>
    </div>
  );
}

function AgentToastBridge() {
  const { addToast, confirm } = useToast();
  useEffect(() => {
    registerGlobalToast(addToast);
    registerGlobalConfirm(confirm);
  }, [addToast, confirm]);
  return null;
}

export default function AgentLayoutClient({ children }: { children: React.ReactNode }) {
  return (
    <CyberToastProvider>
      <AgentToastBridge />
      <AgentLayoutInner>{children}</AgentLayoutInner>
    </CyberToastProvider>
  );
}
