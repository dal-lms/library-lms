/**
 * Digital Angkor Library — Bilingual Dictionary (English default + Khmer)
 */
window.LMSI18n = (() => {
  const dict = {
    en: {
      brand: "Digital Angkor Library",
      tagline: "Academic Physical & Digital Library System",
      nav_home: "Home",
      nav_explore: "Explore Books",
      nav_physical: "Physical Collection",
      nav_digital: "Digital Collection",
      nav_categories: "Categories",
      nav_authors: "Authors",
      nav_about: "About Us",
      nav_contact: "Contact",
      nav_login: "Login / Register",
      nav_portal: "My Library",
      nav_admin: "Admin Center",
      hero_badge: "Integrated Library Management System",
      hero_title: "Preserving Knowledge, Empowering Khmer & Global Scholarship",
      hero_sub: "Search physical books across campus shelves, read digital PDF collections online, track borrowing and reservations, and manage library operations seamlessly.",
      search_placeholder: "Search by title, author, ISBN, keyword, or call number...",
      search_btn: "Search Catalog",
      stat_titles: "Catalog Titles",
      stat_copies: "Physical Copies",
      stat_ebooks: "Digital E-Books",
      stat_members: "Active Members",
      sec_featured: "Featured & Popular Books",
      sec_recent: "Recently Added Books",
      sec_digital: "Digital E-Book Collection",
      sec_physical: "Physical Book Collection",
      sec_categories: "Browse Categories",
      sec_authors: "Featured Authors",
      sec_announcements: "Latest Announcements",
      sec_contact: "Library Hours & Contact",
      btn_details: "View Details",
      btn_read: "Read Online",
      btn_reserve: "Reserve Copy",
      status_available: "Available",
      status_borrowed: "Borrowed",
      status_reserved: "Reserved",
      footer_rights: "Digital Angkor Library. Built for free academic publishing."
    },
    kh: {
      brand: "បណ្ណាល័យឌីជីថលអង្គរ",
      tagline: "ប្រព័ន្ធគ្រប់គ្រងបណ្ណាល័យរូបវន្ត និងឌីជីថល",
      nav_home: "ទំព័រដើម",
      nav_explore: "ស្វែងរកសៀវភៅ",
      nav_physical: "បណ្តុំសៀវភៅបោះពុម្ព",
      nav_digital: "បណ្តុំឌីជីថល",
      nav_categories: "ប្រភេទសៀវភៅ",
      nav_authors: "អ្នកនិពន្ធ",
      nav_about: "អំពីយើង",
      nav_contact: "ទំនាក់ទំនង",
      nav_login: "ចូលគណនី / ចុះឈ្មោះ",
      nav_portal: "បណ្ណាល័យរបស់ខ្ញុំ",
      nav_admin: "ផ្ទាំងគ្រប់គ្រង",
      hero_badge: "ប្រព័ន្ធគ្រប់គ្រងបណ្ណាល័យរួមបញ្ចូលគ្នា",
      hero_title: "អភិរក្សចំណេះដឹង លើកកម្ពស់ការសិក្សាស្រាវជ្រាវខ្មែរ និងសកល",
      hero_sub: "ស្វែងរកសៀវភៅបោះពុម្ពនៅលើធ្នើ អានសៀវភៅអេឡិចត្រូនិច PDF តាមអនឡាញ តាមដានការខ្ចី និងកក់សៀវភៅបានយ៉ាងងាយស្រួល។",
      search_placeholder: "ស្វែងរកតាមចំណងជើង អ្នកនិពន្ធ ISBN ឬលេខសម្គាល់...",
      search_btn: "ស្វែងរក",
      stat_titles: "ចំណងជើងសៀវភៅ",
      stat_copies: "ច្បាប់សៀវភៅបោះពុម្ព",
      stat_ebooks: "សៀវភៅឌីជីថល",
      stat_members: "សមាជិកសកម្ម",
      sec_featured: "សៀវភៅពេញនិយម និងពិសេស",
      sec_recent: "សៀវភៅទើបបន្ថែមថ្មី",
      sec_digital: "បណ្តុំសៀវភៅអេឡិចត្រូនិច (E-Books)",
      sec_physical: "បណ្តុំសៀវភៅបោះពុម្ព",
      sec_categories: "រុករកតាមប្រភេទ",
      sec_authors: "អ្នកនិពន្ធលេចធ្លោ",
      sec_announcements: "សេចក្តីជូនដំណឹងថ្មីៗ",
      sec_contact: "ម៉ោងធ្វើការ និងទំនាក់ទំនង",
      btn_details: "មើលព័ត៌មានលម្អិត",
      btn_read: "អានអនឡាញ",
      btn_reserve: "កក់សៀវភៅ",
      status_available: "មានទំនេរ",
      status_borrowed: "បានខ្ចី",
      status_reserved: "បានកក់",
      footer_rights: "បណ្ណាល័យឌីជីថលអង្គរ។ បង្កើតឡើងសម្រាប់ការអប់រំឥតគិតថ្លៃ។"
    }
  };

  let currentLang = localStorage.getItem("dal_lang") || (window.LMS_CONFIG?.DEFAULT_LANG || "en");

  function t(key) {
    return (dict[currentLang] && dict[currentLang][key]) || dict.en[key] || key;
  }

  function apply() {
    document.documentElement.lang = currentLang === "kh" ? "km" : "en";
    document.body.classList.toggle("lang-kh", currentLang === "kh");
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
    });
    document.querySelectorAll("[data-lang-toggle]").forEach((btn) => {
      btn.textContent = currentLang === "en" ? "ខ្មែរ / EN" : "EN / ខ្មែរ";
    });
  }

  function toggle() {
    currentLang = currentLang === "en" ? "kh" : "en";
    localStorage.setItem("dal_lang", currentLang);
    apply();
    window.dispatchEvent(new CustomEvent("dal:langchange", { detail: { lang: currentLang } }));
  }

  function getLang() {
    return currentLang;
  }

  return { t, apply, toggle, getLang };
})();
