import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums';

export const IS_PUBLIC_KEY = 'isPublic';
export const ROLES_KEY = 'roles';
export const OPTIONAL_AUTH_KEY = 'optionalAuth';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const OptionalAuth = () => SetMetadata(OPTIONAL_AUTH_KEY, true);

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
