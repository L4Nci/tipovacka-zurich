import { translate, locales, supportedLocales, type Locale } from '../i18n/index.ts';
import React, { Dispatch, SetStateAction, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Flame, LogOut, Pencil, X } from 'lucide-react';
import { Player } from '../types.ts';
import ProfileCommunityPanel from './ProfileCommunityPanel.tsx';

const avatarEmojis = [
  '😀', '😎', '🤖', '👑', '🦊', '🐺', '🦁', '🚀', '⚽', '🏒',
  '🐯', '🐼', '🐨', '🐵', '🦅', '🦉', '🦈', '🐙', '🦖', '🐉',
  '🦄', '🐸', '🐧', '🦔', '🦥', '🐻', '🐗', '🦇', '🐬', '🐢',
  '🦂', '🐍', '🦋', '🐞', '🐝', '🐿️', '🦝', '🐱', '🐶'
];

const avatarColors = ['#fee2e2', '#ffedd5', '#fef3c7', '#dcfce7', '#ccfbf1', '#dbeafe', '#e0e7ff', '#f3e8ff', '#fce7f3', '#e2e8f0'];

type UserAvatarComponent = React.ComponentType<{
  player?: Pick<Player, 'username' | 'avatar_emoji' | 'avatar_bg'> | null;
  size?: 'sm' | 'md' | 'lg';
}>;

type ProfileStats = Player & {
  currentStreak?: number;
  bestStreak?: number;
  history?: { points: number; res: 'W' | 'L' | 'E' }[];
};

type ProfileScreenProps = {
  t: any;
  lang: Locale;
  user: Player;
  accountEmail: string | null;
  onManageAccount: () => void;
  onSaveProfileName: (displayName: string) => Promise<void>;
  currentUserStats: ProfileStats;
  currentUserRank: number | null;
  currentUserLeaderGap: number;
  logoutError: string;
  isLoggingOut: boolean;
  avatarData: { emoji: string; bg: string };
  showAvatarEditor: boolean;
  setShowAvatarEditor: Dispatch<SetStateAction<boolean>>;
  avatarMsg: string;
  avatarError: string;
  onSaveAvatar: (emoji?: string, bg?: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onChangeLanguage: (language: Locale) => Promise<void>;
  UserAvatar: UserAvatarComponent;
  communityEnabled: boolean;
  badgesEnabled: boolean;
};

export default function ProfileScreen({
  t,
  lang,
  user,
  accountEmail,
  onManageAccount,
  onSaveProfileName,
  currentUserStats,
  currentUserRank,
  currentUserLeaderGap,
  logoutError,
  isLoggingOut,
  avatarData,
  showAvatarEditor,
  setShowAvatarEditor,
  avatarMsg,
  avatarError,
  onSaveAvatar,
  onLogout,
  onChangeLanguage,
  UserAvatar,
  communityEnabled,
  badgesEnabled
}: ProfileScreenProps) {
  const [displayName, setDisplayName] = useState(user.display_name || user.username);
  const [profileSaving, setProfileSaving] = useState(false);
  const profileSavingRef = useRef(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const changeLanguage = async (language: Locale) => {
    if (profileSavingRef.current) return;
    profileSavingRef.current = true;
    setProfileSaving(true);
    setProfileError('');
    try { await onChangeLanguage(language); }
    catch (failure: unknown) { setProfileError(failure instanceof Error ? failure.message : translate(lang, "profileScreen.unableToSaveTheLanguage")); }
    finally { profileSavingRef.current = false; setProfileSaving(false); }
  };
  const saveAvatar = async (emoji: string, bg: string) => {
    if (profileSavingRef.current) return;
    profileSavingRef.current = true;
    setProfileSaving(true);
    try { await onSaveAvatar(emoji, bg); }
    finally { profileSavingRef.current = false; setProfileSaving(false); }
  };
  return (
    <motion.div
      key="profile"
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className="space-y-4"
    >
      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 flex flex-col items-center transition-colors">
        <div className="mb-4 relative">
          <UserAvatar player={user} size="lg" />
          <button
            type="button"
            disabled={profileSaving}
            onClick={() => setShowAvatarEditor(true)}
            className="absolute -right-1 -bottom-1 inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-white shadow-lg ring-4 ring-white active:scale-95 transition-all"
            aria-label={translate(lang, "profileScreen.editAvatar")}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </div>
        <h2 className="text-xl font-black text-slate-900 uppercase transition-colors">{user.username}</h2>
        <form className="mt-4 w-full space-y-3" onSubmit={async event => {
          event.preventDefault();
          if (profileSavingRef.current) return;
          profileSavingRef.current = true;
          setProfileSaving(true);
          setProfileError('');
          setProfileMessage('');
          try {
            await onSaveProfileName(displayName);
            setProfileMessage(translate(lang, "profileScreen.nameSaved"));
          } catch (failure: unknown) {
            setProfileError(failure instanceof Error ? failure.message : (translate(lang, "profileScreen.unableToSaveName")));
          } finally { profileSavingRef.current = false; setProfileSaving(false); }
        }}>
          <label className="block text-xs font-bold text-slate-500">{translate(lang, "authScreen.displayName")}
            <input required minLength={2} maxLength={40} autoComplete="nickname" value={displayName} onChange={event => setDisplayName(event.target.value)} className="mt-2 w-full rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-red-600" />
          </label>
          <button type="submit" disabled={profileSaving} className="min-h-11 w-full rounded-2xl bg-slate-900 text-xs font-bold text-white disabled:opacity-60">{profileSaving ? (translate(lang, "authScreen.saving")) : (translate(lang, "profileScreen.saveName"))}</button>
          {profileMessage ? <p className="text-center text-xs text-green-700" role="status">{profileMessage}</p> : null}
          {profileError ? <p className="text-center text-xs text-red-600" role="alert">{profileError}</p> : null}
        </form>
        {(currentUserStats.currentStreak ?? 0) >= 3 && (
          <div className="mt-2 flex items-center gap-1 text-orange-500 font-black italic text-sm">
            <Flame className="w-4 h-4 fill-current" />
            {(currentUserStats.currentStreak ?? 0) >= 7 ? 'GOAT' :
             (currentUserStats.currentStreak ?? 0) >= 5 ? 'ON FIRE' : 'HOT'}
          </div>
        )}
      </div>

      <AnimatePresence>
        {showAvatarEditor && (
          <motion.div
            key="avatar-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] bg-slate-900/40 backdrop-blur-sm flex items-end sm:items-center justify-center px-4 pb-4"
            onClick={() => setShowAvatarEditor(false)}
          >
            <motion.div
              initial={{ y: 24, scale: 0.98 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: 24, scale: 0.98 }}
              className="w-full max-w-sm bg-white rounded-3xl p-6 shadow-2xl border border-slate-100"
              onClick={event => event.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest">
                  {translate(lang, "profileScreen.avatar")}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAvatarEditor(false)}
                  className="w-8 h-8 rounded-full bg-slate-50 text-slate-500 flex items-center justify-center hover:bg-slate-100"
                  aria-label={translate(lang, "profileScreen.closeAvatarEditor")}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex justify-center mb-4">
                <UserAvatar player={{ username: user.username, avatar_emoji: avatarData.emoji, avatar_bg: avatarData.bg }} size="lg" />
              </div>
              <div className="grid grid-cols-5 gap-2 mb-4">
                {avatarEmojis.map(emoji => (
                  <button
                    key={emoji}
                    type="button"
                    disabled={profileSaving}
                    onClick={() => void saveAvatar(emoji, avatarData.bg)}
                    className={`h-10 rounded-xl text-xl border transition-all ${avatarData.emoji === emoji ? 'border-red-600 bg-red-50 shadow-sm scale-105' : 'border-slate-100 bg-slate-50 hover:border-slate-200'}`}
                    aria-label={`Avatar ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-5 gap-2">
                {avatarColors.map(color => (
                  <button
                    key={color}
                    type="button"
                    disabled={profileSaving}
                    onClick={() => void saveAvatar(avatarData.emoji, color)}
                    className={`h-9 rounded-xl border transition-all ${avatarData.bg === color ? 'border-slate-900 ring-2 ring-slate-900/10 scale-105' : 'border-white hover:border-slate-200'}`}
                    style={{ backgroundColor: color }}
                    aria-label={`Avatar color ${color}`}
                  />
                ))}
              </div>
              {avatarMsg && <p className="text-[10px] text-green-600 font-bold text-center mt-3">{avatarMsg}</p>}
              {avatarError && <p className="text-[10px] text-red-600 font-bold text-center mt-3">{avatarError}</p>}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ProfileCommunityPanel
        userId={user.id}
        lang={lang}
        communityEnabled={communityEnabled}
        badgesEnabled={badgesEnabled}
      />

      {!communityEnabled && currentUserRank !== null && (
        <>
          <p className="px-1 text-[10px] font-black uppercase tracking-widest text-slate-400">
            {translate(lang, "profileScreen.currentCompetition")}
          </p>
      <div className="bg-white rounded-3xl p-4 shadow-sm border border-slate-100 transition-colors">
        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 text-center">{translate(lang, "profileScreen.historyLast10")}</h3>
        <div className="grid grid-cols-10 gap-1">
          {(currentUserStats.history ?? []).map((h, idx) => (
            <div key={idx} className="min-w-0 flex flex-col items-center gap-0.5">
              <div className={`aspect-square w-full rounded-lg flex items-center justify-center text-[9px] font-black border transition-colors ${
                h.res === 'E' ? 'bg-emerald-500 text-white border-emerald-600 shadow-sm shadow-emerald-100' :
                h.res === 'W' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' :
                'bg-slate-50 text-slate-400 border-slate-100'
              }`}>
                {h.res === 'L' ? '0' : `+${h.points}`}
              </div>
              <span className="text-[7px] font-bold leading-none text-slate-300">
                {h.res === 'E' ? '✔✔' : h.res === 'W' ? '✔' : '✖'}
              </span>
            </div>
          ))}
          {(currentUserStats.history ?? []).length === 0 && <p className="col-span-10 text-center text-[10px] text-slate-400 italic">{translate(lang, "profileScreen.noHistoryYet")}</p>}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="bg-white rounded-2xl p-3 shadow-sm border border-slate-100 flex flex-col items-center transition-colors">
          <p className="text-[9px] font-bold text-slate-400 uppercase whitespace-nowrap">{t.totalPoints}</p>
          <p className="mt-1 text-2xl font-black leading-none text-red-600 transition-colors">{currentUserStats.total_points}</p>
        </div>
        <div className="bg-white rounded-2xl p-3 shadow-sm border border-slate-100 flex flex-col items-center transition-colors">
          <p className="text-[9px] font-bold text-slate-400 uppercase whitespace-nowrap">{translate(lang, "rank")}</p>
          <p className="mt-1 text-2xl font-black leading-none text-slate-900 transition-colors">#{currentUserRank ?? '-'}</p>
        </div>
        <div className="bg-white rounded-2xl p-3 shadow-sm border border-slate-100 flex flex-col items-center transition-colors">
          <p className="text-[9px] font-bold text-slate-400 uppercase whitespace-nowrap">{translate(lang, "profileScreen.toLeader")}</p>
          <p className="mt-1 text-2xl font-black leading-none text-slate-900 transition-colors">{currentUserLeaderGap}</p>
        </div>
      </div>

      <div className="bg-white rounded-3xl p-3 shadow-sm border border-slate-100 transition-colors">
        <div className="grid grid-cols-4 gap-1.5">
          <div className="min-w-0 rounded-xl bg-slate-50 px-1.5 py-2">
            <p className="text-[9px] font-black uppercase leading-none text-slate-400">{t.exact}</p>
            <p className="mt-1 text-sm font-black leading-none text-slate-800">{currentUserStats.exact_hits ?? 0}</p>
          </div>
          <div className="min-w-0 rounded-xl bg-slate-50 px-1.5 py-2">
            <p className="text-[9px] font-black uppercase leading-none text-slate-400">{t.goalDiff}</p>
            <p className="mt-1 text-sm font-black leading-none text-slate-800">{currentUserStats.goal_difference_hits ?? 0}</p>
          </div>
          <div className="min-w-0 rounded-xl bg-slate-50 px-1.5 py-2">
            <p className="text-[9px] font-black uppercase leading-none text-slate-400">{t.winner}</p>
            <p className="mt-1 text-sm font-black leading-none text-slate-800">{currentUserStats.winner_hits ?? 0}</p>
          </div>
          <div className="min-w-0 rounded-xl bg-slate-50 px-1.5 py-2">
            <p className="text-[9px] font-black uppercase leading-none text-slate-400">{t.draw}</p>
            <p className="mt-1 text-sm font-black leading-none text-slate-800">{currentUserStats.draw_hits ?? 0}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="bg-white rounded-2xl p-3 shadow-sm border border-slate-100 flex flex-col items-center transition-colors">
          <p className="text-[9px] font-bold text-slate-400 uppercase whitespace-nowrap">{translate(lang, "bestStreak")}</p>
          <p className="mt-1 text-2xl font-black leading-none text-slate-900 transition-colors">{currentUserStats.bestStreak}</p>
        </div>
        <div className="bg-white rounded-2xl p-3 shadow-sm border border-slate-100 flex flex-col items-center transition-colors">
          <p className="text-[9px] font-bold text-slate-400 uppercase whitespace-nowrap">{translate(lang, "currentStreak")}</p>
          <div className="flex items-center gap-2">
            <p className="mt-1 text-2xl font-black leading-none text-orange-500 transition-colors">{currentUserStats.currentStreak}</p>
            <Flame className={`w-4 h-4 ${(currentUserStats.currentStreak ?? 0) >= 3 ? 'text-orange-500 fill-current' : 'text-slate-100'}`} />
          </div>
        </div>
      </div>
        </>
      )}

      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 transition-colors">
        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">
          {translate(lang, "profileScreen.account")}
        </h3>
        <div className="space-y-3">
          <div className="rounded-2xl bg-slate-50 px-4 py-3">
            <p className="text-[9px] font-black uppercase text-slate-400">E-mail</p>
            <p className="mt-1 truncate text-xs font-semibold text-slate-700">
              {accountEmail || (translate(lang, "profileScreen.notAvailable"))}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50 px-4 py-3">
            <p className="text-[9px] font-black uppercase text-slate-400">
              {translate(lang, "profileScreen.signInMethods")}
            </p>
            <p className="mt-1 text-xs font-semibold text-slate-700">
              Clerk
            </p>
          </div>
        </div>
      </div>

      {user.role === 'admin' && (
        <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-400">Administrace</h3>
          <p className="mb-4 text-xs leading-relaxed text-slate-500">Úkolník a správa aplikace. Vidíš to jen ty jako admin.</p>
          <a href="/admin/board" className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-red-600 text-xs font-black text-white">Otevřít Úkolník</a>
        </div>
      )}

      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-400">{translate(lang, "profileScreen.accountSecurity")}</h3>
        <p className="mb-4 text-xs leading-relaxed text-slate-500">{translate(lang, "profileScreen.manageYourEmailPasswordAndSignedInDevicesIn")}</p>
        <button type="button" onClick={onManageAccount} className="min-h-12 w-full rounded-2xl bg-slate-900 text-xs font-black text-white">{translate(lang, "profileScreen.manageAccount")}</button>
      </div>

      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 transition-colors">
        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">{t.langSelect}</h3>
        <div className="grid grid-cols-2 gap-4">
          {supportedLocales.map(locale => <button key={locale} type="button" lang={locale} aria-pressed={lang === locale}
            disabled={profileSaving} onClick={() => void changeLanguage(locale)}
            className={`py-3 rounded-2xl font-black border-2 transition-all ${lang === locale ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-400 border-slate-100'}`}
          >{locales[locale].label}</button>)}
        </div>
      </div>

      <button
        onClick={onLogout}
        disabled={isLoggingOut}
        className="w-full py-4 bg-slate-50 text-slate-400 rounded-3xl font-bold uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 hover:text-red-500 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <LogOut className="w-4 h-4" />
        {isLoggingOut
          ? (translate(lang, "profileScreen.loggingOut"))
          : (translate(lang, "logout"))}
      </button>
      {logoutError && (
        <p className="rounded-2xl bg-red-50 px-4 py-3 text-center text-[10px] font-bold text-red-600">
          {logoutError}
        </p>
      )}
    </motion.div>
  );
}
