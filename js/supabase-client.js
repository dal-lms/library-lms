/**
 * Digital Angkor Library — Supabase Client, Auth, RBAC, Soft-Delete & Audit Helper
 */
window.LMSApi = (() => {
  const cfg = window.LMS_CONFIG || {};
  let client = null;
  let currentSession = null;
  let currentProfile = null;
  let currentMember = null;
  const MEMBER_SESSION_KEY = "dal_member_session";

  function getClient() {
    if (client) return client;
    if (!window.supabase || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
      throw new Error("Supabase SDK or config.js is missing.");
    }
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    return client;
  }

  async function loadAuthContext() {
    const sb = getClient();
    const { data: { session } } = await sb.auth.getSession();
    currentSession = session;
    currentProfile = null;
    currentMember = null;

    if (session?.user) {
      const { data: profile } = await sb
        .from("profiles")
        .select("*")
        .eq("id", session.user.id)
        .maybeSingle();
      currentProfile = profile || {
        id: session.user.id,
        email: session.user.email,
        full_name: session.user.user_metadata?.full_name || session.user.email,
        role: "Member",
        status: "Active"
      };

      const { data: member } = await sb
        .from("members")
        .select("*")
        .eq("user_id", session.user.id)
        .maybeSingle();
      currentMember = member || null;
    } else {
      try {
        const saved = JSON.parse(localStorage.getItem(MEMBER_SESSION_KEY) || "null");
        if (saved?.member?.id) {
          currentMember = saved.member;
          currentProfile = {
            id: saved.member.id,
            email: saved.member.email || saved.member.membership_code,
            full_name: saved.member.name_en || saved.member.membership_code,
            role: "Member",
            status: saved.member.status || "Active"
          };
        }
      } catch {
        localStorage.removeItem(MEMBER_SESSION_KEY);
      }
    }

    return { session: currentSession, profile: currentProfile, member: currentMember };
  }

  function isStaff() {
    const role = (currentProfile?.role || "").toLowerCase();
    return role === "super administrator" || role === "librarian" || role === "admin";
  }

  function isSuperAdmin() {
    return (currentProfile?.role || "").toLowerCase() === "super administrator";
  }

  function isAuthenticated() {
    return Boolean(currentSession?.user || currentMember?.id);
  }

  async function signIn(identifier, password) {
    const sb = getClient();
    const idVal = String(identifier || "").trim();
    if (!idVal || !password) throw new Error("Please enter your Email or Member ID and Password.");

    // Member ID login (no @ sign) — uses secure RPC so RLS protects the members table
    if (!idVal.includes("@")) {
      const { data: rpcRes, error: rpcErr } = await sb.rpc("verify_member_login", {
        p_member_id: idVal,
        p_password: String(password)
      });

      if (rpcErr) {
        if (String(rpcErr.message || "").includes("verify_member_login")) {
          throw new Error("Member ID login setup is missing. Please run sql/006_member_login_rpc.sql in Supabase SQL Editor.");
        }
        throw new Error(`Login check failed: ${rpcErr.message}`);
      }
      if (!rpcRes?.ok || !rpcRes?.member) {
        throw new Error(rpcRes?.error || "Member ID not found. Please check your card ID.");
      }

      const safeMember = { ...rpcRes.member };
      localStorage.setItem(MEMBER_SESSION_KEY, JSON.stringify({ member: safeMember, signed_in_at: new Date().toISOString() }));
      currentSession = null;
      currentMember = safeMember;
      currentProfile = {
        id: safeMember.id,
        email: safeMember.email || safeMember.membership_code,
        full_name: safeMember.name_en || safeMember.membership_code,
        role: "Member",
        status: safeMember.status || "Active"
      };
      return { member: safeMember, mode: "member_id" };
    }

    // Standard Supabase Auth email login (staff or linked accounts)
    localStorage.removeItem(MEMBER_SESSION_KEY);
    const { data, error } = await sb.auth.signInWithPassword({ email: idVal, password });
    if (error) throw error;
    await loadAuthContext();
    return data;
  }

  async function signUp(email, password, fullName, nameKh = "", phone = "") {
    const sb = getClient();
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName } }
    });
    if (error) throw error;
    if (data.user) {
      await sb.from("profiles").upsert({
        id: data.user.id,
        email,
        full_name: fullName,
        role: "Member",
        status: "Active"
      }, { onConflict: "id" });

      const code = `DAL-${String(Date.now()).slice(-5).padStart(5, "0")}`;
      await sb.from("members").insert({
        user_id: data.user.id,
        membership_code: code,
        name_en: fullName,
        name_kh: nameKh || null,
        email,
        phone: phone || null,
        member_type: "General Reader",
        status: "Active"
      }).select().maybeSingle();
    }
    return data;
  }

  async function signOut() {
    localStorage.removeItem(MEMBER_SESSION_KEY);
    const sb = getClient();
    if (currentSession?.user) {
      await sb.auth.signOut().catch(() => {});
    }
    currentSession = null;
    currentProfile = null;
    currentMember = null;
  }

  async function logAudit(action, target, details = "") {
    try {
      if (!currentSession?.user) return;
      const sb = getClient();
      await sb.from("audit_logs").insert({
        actor_id: currentSession.user.id,
        actor_email: currentProfile?.email || currentSession.user.email,
        action,
        target: String(target || ""),
        details: typeof details === "string" ? details : JSON.stringify(details)
      });
    } catch {
      // Never block UI flow on audit log insert issues
    }
  }

  /**
   * Soft-delete to Recycle Bin (`deleted_records`) before removing/archiving active row.
   */
  async function softDelete(tableName, record, reason = "Deleted by administrator") {
    const sb = getClient();
    const recordId = record?.id ? String(record.id) : "";
    const label = record?.title || record?.name_en || record?.full_name || record?.accession_no || record?.txn_code || recordId;

    const { error: binErr } = await sb.from("deleted_records").insert({
      source_table: tableName,
      original_id: recordId,
      record_label: label,
      snapshot: record,
      deleted_by: currentProfile?.email || currentSession?.user?.email || "system",
      reason
    });
    if (binErr) {
      throw new Error(`Recycle Bin safeguard failed (${binErr.message}). No record was deleted.`);
    }

    if (tableName === "books" && "archived" in record) {
      const { error } = await sb.from(tableName).update({ archived: true }).eq("id", record.id);
      if (error) throw error;
    } else {
      const { error } = await sb.from(tableName).delete().eq("id", record.id);
      if (error) throw error;
    }

    await logAudit("SOFT_DELETE", `${tableName}:${recordId}`, label);
  }

  /**
   * Resolve a digital resource URL securely.
   * Storage-hosted PDFs use time-limited signed URLs; external URLs validate protocol.
   */
  function canAccessDigital(resource) {
    if (!resource) return false;
    const level = String(resource.access_level || "Public").trim().toLowerCase();
    if (level === "public") return true;
    if (isStaff()) return true; // Librarian, Admin, Super Administrator always have access
    if (!isAuthenticated()) return false;

    const mType = String(currentMember?.member_type || "").trim().toLowerCase();
    if (level === "faculty") {
      return mType === "faculty";
    }
    if (level === "register member" || level === "registered member" || level === "members only" || level === "member") {
      const allowedTypes = ["student", "faculty", "staff", "alumni", "general reader", "researcher"];
      return !mType || allowedTypes.includes(mType);
    }
    return isAuthenticated();
  }

  async function resolveResourceUrl(resource) {
    if (!resource) return "";
    const level = String(resource.access_level || "Public").trim().toLowerCase();
    if (level !== "public" && !isAuthenticated()) {
      throw new Error("Please sign in to access this digital resource.");
    }
    if ((level === "private" || level === "admin only") && !isStaff()) {
      throw new Error("Administrator or Staff authorization is required for this e-book.");
    }
    if (!canAccessDigital(resource)) {
      throw new Error(`This e-book requires "${resource.access_level}" access.`);
    }

    if (resource.storage_path) {
      const sb = getClient();
      const bucket = cfg.STORAGE_BUCKET_EBOOKS || "ebooks";
      // Normalize path: strip leading "/" and accidental "ebooks/" prefix
      let cleanPath = String(resource.storage_path).trim().replace(/^\/+/, "");
      if (cleanPath.toLowerCase().startsWith(bucket.toLowerCase() + "/")) {
        cleanPath = cleanPath.slice(bucket.length + 1);
      }

      // 1) Try signed URL first
      const { data: signedData, error: signedErr } = await sb.storage.from(bucket).createSignedUrl(cleanPath, 3600);
      if (!signedErr && signedData?.signedUrl) {
        return signedData.signedUrl;
      }

      // 2) Fallback to public URL (works when bucket is public or RLS policy allows SELECT)
      const { data: pubData } = sb.storage.from(bucket).getPublicUrl(cleanPath);
      if (pubData?.publicUrl && !resource.resource_url) {
        return pubData.publicUrl;
      }

      // 3) Fallback to external resource_url if configured
      const extFallback = window.LMSUtils.safeUrl(resource.resource_url);
      if (extFallback) return extFallback;

      if (pubData?.publicUrl) return pubData.publicUrl;
      throw new Error(`Storage file not accessible (${signedErr?.message || "Object not found"}). Run sql/008_v14_ebooks_storage_policy.sql in Supabase or re-upload the PDF.`);
    }

    const external = window.LMSUtils.safeUrl(resource.resource_url);
    if (!external) throw new Error("No valid resource URL is configured.");
    return external;
  }

  async function fetchSettings() {
    const sb = getClient();
    const { data } = await sb.from("settings").select("*").eq("id", 1).maybeSingle();
    return data || {
      library_name_en: "Digital Angkor Library",
      library_name_kh: "បណ្ណាល័យឌីជីថលអង្គរ",
      address: "Russian Federation Blvd, Khan Tuol Kork, Phnom Penh, Cambodia",
      phone: "+855 23 882 100",
      email: "library@ppu.edu.kh",
      hours: "Mon–Fri: 7:30 AM – 8:00 PM | Sat: 8:00 AM – 5:00 PM | Sun: Closed",
      academic_year: "2026–2027",
      khr_rate: 4050,
      max_borrow_limit: 5,
      loan_duration_days: 14,
      max_renewals: 2,
      fine_per_day_usd: 0.50,
      grace_period_days: 1,
      reservation_pickup_days: 3
    };
  }

  return {
    getClient,
    loadAuthContext,
    getSession: () => currentSession,
    getProfile: () => currentProfile,
    getMember: () => currentMember,
    isStaff,
    isSuperAdmin,
    isAuthenticated,
    isMemberIdSession: () => Boolean(!currentSession?.user && currentMember?.id),
    signIn,
    signUp,
    signOut,
    logAudit,
    softDelete,
    canAccessDigital,
    resolveResourceUrl,
    fetchSettings
  };
})();
