/**
 * Settings & Admin API client.
 */
import { apiAdmin } from './client';
import type {
  CompanyResponse,
  SettingsUpdateResponse,
  AdminUserListResponse,
  UserPermissionsResponse,
  CronStatusResponse,
} from '@/types/api';

export const settingsApi = {
  /** Get company info (public, no auth) */
  getCompanyInfo(): Promise<CompanyResponse> {
    return apiAdmin<CompanyResponse>('/api/company');
  },

  /** Get company settings (admin) - uses /api/company (same as getCompanyInfo but with admin auth) */
  getSettings(): Promise<CompanyResponse> {
    return apiAdmin<CompanyResponse>('/api/company');
  },

  /** Update settings - uses /api/company POST */
  updateSettings(payload: Record<string, unknown>): Promise<SettingsUpdateResponse> {
    return apiAdmin<SettingsUpdateResponse>('/api/company', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Get admin users */
  listAdminUsers(): Promise<AdminUserListResponse> {
    return apiAdmin<AdminUserListResponse>('/api/admin/users');
  },

  /** Get user permissions */
  getUserPermissions(userId: string): Promise<UserPermissionsResponse> {
    return apiAdmin<UserPermissionsResponse>(`/api/admin/users/${userId}/permissions`);
  },

  /** Get cron status */
  getCronStatus(): Promise<CronStatusResponse> {
    return apiAdmin<CronStatusResponse>('/api/cron/status');
  },
};
