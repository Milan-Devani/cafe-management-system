const managerRoles = ['owner', 'manager', 'admin']

export function canManageOwnerWorkspace(role: string) {
  return managerRoles.includes(role)
}
