'use client';

import { createContext, useContext } from 'react';

/**
 * Permissions of the signed-in admin, loaded once by the admin layout from
 * /api/admin/users/{id}/permissions. Pages use it to hide actions the account
 * cannot open (the API still enforces every permission on its own).
 */
export const AdminPermissionsContext = createContext<string[]>([]);

export function useAdminPermissions(): string[] {
  return useContext(AdminPermissionsContext);
}

export const DestinationContext = createContext<(href: string) => boolean>(() => false);
export const useAdminDestination = () => useContext(DestinationContext);

export const GlobalOperatorContext = createContext(false);
export const useGlobalOperator = () => useContext(GlobalOperatorContext);
