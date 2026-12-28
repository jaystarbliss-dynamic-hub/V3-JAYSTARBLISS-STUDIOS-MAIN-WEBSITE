/* eslint-disable react-refresh/only-export-components */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { auth } from "../lib/firebase";
import {
  LOGOUT_BROADCAST_KEY,
  applyWorkspaceSessionStorage,
  clearWorkspaceSessionStorage,
  performUnifiedLogout,
  readPreferredWorkspace,
  resolveAccountWorkspaces,
  type ResolvedAccount,
} from "../lib/unifiedAuthService";
import {
  pickValidatedPreferredWorkspace,
  resolveDestinationForWorkspace,
  type AuthorizedWorkspace,
} from "../../api/_lib/unified-auth-core";
import { readGoogleRedirectIntent } from "../lib/googleAuthRedirect";

interface AuthContextValue {
  firebaseUser: User | null;
  account: ResolvedAccount | null;
  workspaces: AuthorizedWorkspace[];
  activeWorkspace: AuthorizedWorkspace | null;
  authLoading: boolean;
  sessionError: string | null;
  commitAuthenticatedAccount: (user: User, resolved: ResolvedAccount) => void;
  selectWorkspace: (
    workspace: AuthorizedWorkspace,
    requestedReturnTo?: string | null
  ) => string;
  refreshAccount: () => Promise<ResolvedAccount | null>;
  logout: (options?: { role?: string }) => Promise<void>;
  clearSessionError: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [account, setAccount] = useState<ResolvedAccount | null>(null);
  const [activeWorkspace, setActiveWorkspace] = useState<AuthorizedWorkspace | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Prevents redundant resolution right after an explicit login already resolved workspaces
  const preCommittedUidRef = useRef<string | null>(null);
  const resolveSequenceRef = useRef(0);

  const hydrateWorkspaceSelection = useCallback((resolved: ResolvedAccount): AuthorizedWorkspace | null => {
    if (resolved.workspaces.length === 1) {
      const only = resolved.workspaces[0];
      applyWorkspaceSessionStorage(only, resolved);
      return only;
    }

    const currentRoleHint = String(sessionStorage.getItem("userRole") || "").toLowerCase();
    const mappedType =
      currentRoleHint.includes("admin")
        ? "admin"
        : currentRoleHint === "school" || currentRoleHint === "staff" || currentRoleHint === "parent" || currentRoleHint === "student"
        ? currentRoleHint
        : null;
    const validatedActive =
      pickValidatedPreferredWorkspace(resolved.workspaces, mappedType) ||
      pickValidatedPreferredWorkspace(resolved.workspaces, readPreferredWorkspace(resolved.uid));

    if (validatedActive) {
      applyWorkspaceSessionStorage(validatedActive, resolved);
    }
    return validatedActive;
  }, []);

  const commitAuthenticatedAccount = useCallback(
    (user: User, resolved: ResolvedAccount) => {
      preCommittedUidRef.current = user.uid;
      setFirebaseUser(user);
      setAccount(resolved);
      setSessionError(null);
      if (resolved.workspaces.length === 1) {
        const only = resolved.workspaces[0];
        applyWorkspaceSessionStorage(only, resolved);
        setActiveWorkspace(only);
      } else {
        setActiveWorkspace(null);
      }
      setAuthLoading(false);
    },
    []
  );

  const selectWorkspace = useCallback(
    (workspace: AuthorizedWorkspace, requestedReturnTo?: string | null): string => {
      if (!account) return "/portal";
      const verified = account.workspaces.find((w) => w.id === workspace.id && w.type === workspace.type);
      if (!verified) return "/portal";
      applyWorkspaceSessionStorage(verified, account);
      setActiveWorkspace(verified);
      return resolveDestinationForWorkspace(verified, requestedReturnTo);
    },
    [account]
  );

  const refreshAccount = useCallback(async (): Promise<ResolvedAccount | null> => {
    const user = auth.currentUser;
    if (!user) {
      setAccount(null);
      setActiveWorkspace(null);
      return null;
    }
    try {
      const resolved = await resolveAccountWorkspaces(user);
      setAccount(resolved);
      setSessionError(null);
      const selected = hydrateWorkspaceSelection(resolved);
      setActiveWorkspace(selected);
      return resolved;
    } catch (err: any) {
      setSessionError(err?.message || "We could not verify your account session.");
      return null;
    }
  }, [hydrateWorkspaceSelection]);

  const logout = useCallback(async (options?: { role?: string }) => {
    preCommittedUidRef.current = null;
    setAccount(null);
    setActiveWorkspace(null);
    setFirebaseUser(null);
    setSessionError(null);
    await performUnifiedLogout({ role: options?.role });
  }, []);

  const clearSessionError = useCallback(() => {
    setSessionError(null);
  }, []);

  // Central Firebase Auth state subscription + smooth session restoration
  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | null = null;

    const init = async () => {
      try {
        if (typeof (auth as any).authStateReady === "function") {
          await Promise.race([
            (auth as any).authStateReady(),
            new Promise<void>((resolve) => setTimeout(resolve, 2500)),
          ]);
        }
      } catch {
        // Proceed with onAuthStateChanged
      }

      if (!mounted) return;

      unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (!mounted) return;
        const seq = ++resolveSequenceRef.current;

        if (!user) {
          preCommittedUidRef.current = null;
          setFirebaseUser(null);
          setAccount(null);
          setActiveWorkspace(null);
          setAuthLoading(false);
          return;
        }

        setFirebaseUser(user);

        // If login flow just committed this exact UID's verified workspaces, skip duplicate fetch
        if (preCommittedUidRef.current === user.uid) {
          setAuthLoading(false);
          return;
        }

        // If the browser just returned to /portal from a full-page signInWithRedirect,
        // let SecurePortalLogin's authoritative getRedirectResult + verify_google_session
        // flow finish first so AuthContext never races or prematurely redirects.
        if (typeof window !== "undefined") {
          const pendingIntent = readGoogleRedirectIntent();
          const onLoginRoute = window.location.pathname === "/portal";
          if (onLoginRoute && pendingIntent?.mode === "signin") {
            setAuthLoading(false);
            return;
          }
        }

        setAuthLoading(true);
        try {
          const resolved = await resolveAccountWorkspaces(user);
          if (!mounted || seq !== resolveSequenceRef.current) return;
          setAccount(resolved);
          setSessionError(null);
          const selected = hydrateWorkspaceSelection(resolved);
          setActiveWorkspace(selected);
        } catch (err: any) {
          if (!mounted || seq !== resolveSequenceRef.current) return;
          // Do not auto-grant access when account cannot be verified or is restricted
          const code = String(err?.code || "");
          if (
            code === "ACCOUNT_RESTRICTED" ||
            code === "TEMP_PASSWORD_EXPIRED" ||
            code === "SESSION_REVOKED" ||
            code === "INVALID_SESSION"
          ) {
            setSessionError(err?.message || "Your account is currently unavailable.");
            await signOut(auth).catch(() => undefined);
            clearWorkspaceSessionStorage();
          }
          setAccount(null);
          setActiveWorkspace(null);
        } finally {
          if (mounted && seq === resolveSequenceRef.current) {
            setAuthLoading(false);
          }
        }
      });
    };

    void init();

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, [hydrateWorkspaceSelection]);

  // Multi-tab logout synchronization
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LOGOUT_BROADCAST_KEY || !event.newValue) return;
      preCommittedUidRef.current = null;
      setAccount(null);
      setActiveWorkspace(null);
      setFirebaseUser(null);
      clearWorkspaceSessionStorage();
      void signOut(auth).catch(() => undefined);

      const path = window.location.pathname;
      if (path.startsWith("/portal/") || path.startsWith("/admin")) {
        window.location.href = "/portal";
      }
    };

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      account,
      workspaces: account?.workspaces || [],
      activeWorkspace,
      authLoading,
      sessionError,
      commitAuthenticatedAccount,
      selectWorkspace,
      refreshAccount,
      logout,
      clearSessionError,
    }),
    [
      firebaseUser,
      account,
      activeWorkspace,
      authLoading,
      sessionError,
      commitAuthenticatedAccount,
      selectWorkspace,
      refreshAccount,
      logout,
      clearSessionError,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}

export default AuthProvider;
