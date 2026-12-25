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

    // Member ID login (no @ sign)
    if (!idVal.includes("@")) {
      const { data: member, error } = await sb
        .from("members")
        .select("*")
        .ilike("membership_code", idVal)
        .maybeSingle();

      if (error) throw new Error(`Login check failed: ${error.message}`);
      if (!member) throw new Error("Member ID not found. Please check your card ID.");
      if (String(member.status || "Active").toLowerCase() !== "active") {
        throw new Error(`This member account is currently ${member.status}. Contact the library desk.`);
      }
      if (!member.login_password) {
        throw new Error("No password is set for this Member ID yet. Please ask the library desk to generate one.");
      }
      if (String(member.login_password) !== String(password)) {
        throw new Error("Incorrect password for this Member ID.");
      }

      const safeMember = { ...member };
      delete safeMember.login_password;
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

      const code = `DAL-M-${String(Date.now()).slice(-6)}`;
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
  async function resolveResourceUrl(resource) {
    if (!resource) return "";
    const level = (resource.access_level || "Public").toLowerCase();
    if (level !== "public" && !isAuthenticated()) {
      throw new Error("Please sign in to access this digital resource.");
    }
    if ((level === "private" || level === "admin only") && !isStaff()) {
      throw new Error("Administrator authorization is required for this resource.");
    }

    if (resource.storage_path) {
      const sb = getClient();
      const bucket = cfg.STORAGE_BUCKET_EBOOKS || "ebooks";
      const { data, error } = await sb.storage.from(bucket).createSignedUrl(resource.storage_path, 3600);
      if (error) throw error;
      return data.signedUrl;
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
    resolveResourceUrl,
    fetchSettings
  };
})();
