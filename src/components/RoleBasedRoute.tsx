import { Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useProfile, UserProfile } from '@/hooks/useProfile';

interface RoleBasedRouteProps {
  children: React.ReactNode;
  allowedRoles: UserProfile['role'][];
  redirectTo?: string;
}

export const RoleBasedRoute = ({ 
  children, 
  allowedRoles, 
  redirectTo = '/403' 
}: RoleBasedRouteProps) => {
  const { profile, loading } = useProfile();

  // //c.log('=== ROLE BASED ROUTE DEBUG ===');
  // //c.log('Loading:', loading);
  // //c.log('Profile:', profile);
  // //c.log('User role:', profile?.role);
  // //c.log('Allowed roles:', allowedRoles);
  // //c.log('Role check result:', profile && allowedRoles.includes(profile.role));
  // //c.log('Will redirect to:', !profile || !allowedRoles.includes(profile.role) ? redirectTo : 'ALLOWED');

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (!profile || !allowedRoles.includes(profile.role)) {
    //c.log('Access denied - redirecting to:', redirectTo);
    return <Navigate to={redirectTo} replace />;
  }

  //c.log('Access granted - rendering children');
  return <>{children}</>;
};