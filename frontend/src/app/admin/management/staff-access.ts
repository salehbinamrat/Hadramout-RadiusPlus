type CurrentStaff = {
  role: string;
  areaId?: string | null;
  permissions: string[];
  effective: string[];
};

// Omission preserves existing grants on an ordinary edit and inherits the
// selected role on creation or a role change. An explicit empty set is invalid.
export function staffAccess(
  form: { role: string; areaId: string; permissions: string[] | null },
  current: CurrentStaff | null,
  templates: Record<string, string[]>,
) {
  const global = form.role === 'SUPER_ADMIN';
  const same = current?.role === form.role;
  const baseline = same ? current.effective : templates[form.role];
  const selected = form.permissions ?? baseline;
  const invalid = !global && form.permissions?.length === 0;
  const changed = !global && !!form.permissions && (!baseline ||
    baseline.length !== form.permissions.length || form.permissions.some(key => !baseline.includes(key)));
  return {
    global,
    selected,
    custom: changed || (same && current.permissions.length > 0),
    fields: invalid ? null : {
      role: same ? undefined : form.role,
      areaId: global || form.areaId === (current?.areaId ?? '') ? undefined : form.areaId || null,
      permissions: changed ? form.permissions : undefined,
    },
  };
}
