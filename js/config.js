/* =====================================================================
   Supabase 連線設定
   =====================================================================
   把 Supabase 專案的兩個值填進來，系統就會自動切換到雲端模式（多人共用）。
   留空則維持單機模式（資料只存在本機瀏覽器）。

   到哪裡拿這兩個值：
     Supabase 控制台 → 左下角 Project Settings → API
       Project URL          → 填 SUPABASE_URL
       Publishable key（舊專案叫 anon / public）→ 填 SUPABASE_ANON_KEY

   ⚠️ 只能填 anon（public）那把金鑰。
      service_role 金鑰有繞過所有權限的能力，絕對不可以放進前端程式碼。
      anon 金鑰本來就設計成公開的，實際的保護來自資料庫的 RLS 政策
      （已寫在 db/schema.sql）。
   ===================================================================== */

window.CAMP_CONFIG = {
  SUPABASE_URL: 'https://drwpczcdcihhjsdrxcvt.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_DZlY74ZEbrh080LW0UHnag_b2iv36-6'
};
