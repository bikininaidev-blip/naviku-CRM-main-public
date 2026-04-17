import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useProfile } from "@/hooks/useProfile";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

const ADMIN_USER_ID = "3212a172-b6c8-417c-811a-735cc0033041";

const ProtectedRoute = ({ children }: ProtectedRouteProps) => {
  const location = useLocation();
  const pathname = location.pathname;

  const { user, loading: authLoading } = useAuth();
  const { profile, loading: profileLoading } = useProfile();

  /** ROUTE RULES */
  const PUBLIC_ROUTES = ["/auth"];           // no login required
  const NO_APPROVAL_ROUTES = ["/pending"];   // login required, approval NOT required

  const isPublicRoute = PUBLIC_ROUTES.some(
    (p) => pathname === p || pathname.startsWith(p + "/")
  );

  const skipApproval = NO_APPROVAL_ROUTES.some(
    (p) => pathname === p || pathname.startsWith(p + "/")
  );

  /** LOADING */
  if (authLoading || (!isPublicRoute && profileLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  /** PUBLIC PAGE (/auth) */
  if (isPublicRoute) {
    return <>{children}</>;
  }

  /** AUTH REQUIRED */
  if (!user) {
    return <Navigate to="/auth" replace state={{ from: location }} />;
  }

  /** ADMIN HARD BYPASS */
  if (user.id === ADMIN_USER_ID) {
    return <>{children}</>;
  }

  /** /pending PAGE (login only, no approval check) */
  if (skipApproval) {
    return <>{children}</>;
  }

  /** APPROVAL REQUIRED FOR EVERYTHING ELSE */
  if (!profile || !profile.user_approved) {
    return <Navigate to="/pending" replace />;
  }

  return <>{children}</>;
};

export default ProtectedRoute;
