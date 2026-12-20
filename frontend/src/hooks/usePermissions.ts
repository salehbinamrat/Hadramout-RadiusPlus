'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { apiAdmin } from '@/lib/api';

/**
 * Hook to check user permissions on client side
 * Usage:
 *
 * const { hasPermission, permissions, loading } = usePermissions();
 *
 * if (hasPermission('users.delete')) {
 *   return <button>Delete</button>
 * }
 */
export function usePermissions() {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const subject = userId && JSON.stringify([userId, session?.user?.role, session?.expires]);
  const [grants, setGrants] = useState<{ subject: string; keys: string[] } | null>(null);

  useEffect(() => {
    setGrants(null);
    if (!userId || !subject) return;
    const controller = new AbortController();
    const read = async () => {
      let keys: string[] = [];
      try {
        const data = await apiAdmin<{ success?: boolean; permissions?: string[] }>(
          `/api/admin/users/${encodeURIComponent(userId)}/permissions`, { signal: controller.signal },
        );
        if (data.success === true && Array.isArray(data.permissions) &&
            data.permissions.every(key => typeof key === 'string')) keys = data.permissions;
      } catch {
        // A failed or cancelled request cannot preserve a previous account's grants.
      }
      if (!controller.signal.aborted) setGrants({ subject, keys });
    };
    void read();
    return () => controller.abort();
  }, [userId, subject]);

  // Effects run after rendering. Never expose a stale account for even one render.
  const current = grants && grants.subject === subject ? grants : null;
  const permissions = current?.keys ?? [];
  const loading = status === 'loading' || Boolean(userId && !current);

  const hasPermission = (permissionKey: string): boolean => {
    return permissions.includes(permissionKey);
  };

  const hasAnyPermission = (permissionKeys: string[]): boolean => {
    return permissionKeys.some((key) => permissions.includes(key));
  };

  const hasAllPermissions = (permissionKeys: string[]): boolean => {
    return permissionKeys.every((key) => permissions.includes(key));
  };

  return {
    // Remount local choices on a different account or role. Cache reads also
    // follow session renewals without resetting an editor just on refocus.
    operatorKey: userId && JSON.stringify([userId, session?.user?.role]),
    isSuperAdmin: status === 'authenticated' && !!userId && session?.user?.role === 'SUPER_ADMIN',
    cacheScope: subject,
    permissions,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    loading,
  };
}
