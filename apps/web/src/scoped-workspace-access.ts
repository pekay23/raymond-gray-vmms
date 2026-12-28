import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { request, sitePath } from './api';

const schema = z.object({ manageHr: z.boolean(), financeOverview: z.boolean(), navigation: z.record(z.string(), z.boolean()) });

export function useScopedWorkspaceAccess(siteId: string, enabled = true) {
  return useQuery({
    queryKey: ['scoped-workspace-access', siteId],
    queryFn: () => request(`${sitePath(siteId)}/workspace-access`, schema),
    enabled,
    retry: false,
  });
}
