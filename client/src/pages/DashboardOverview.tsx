import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.js';
import ScrollReveal from '../components/ScrollReveal.js';
import { calculateMatchScore, normalizeTags, rankMatches, type MatchResult } from '../utils/matching.js';

interface DashboardStats {
  activeProjects: number;
  openCollaborations: number;
  newApplications: number;
  profileViews: number;
}

interface NotificationItem {
  _id: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

interface Recommendation {
  id: string;
  title: string;
  description: string;
  href: string;
  kind: 'Project' | 'Collaboration';
  match: MatchResult;
  matchingSkills: string[];
}

interface OwnerReference { _id?: string | { toString(): string } }
interface ProjectRecord { _id?: string | { toString(): string }; title?: string; shortDescription?: string; description?: string; techStack?: unknown; byUser?: OwnerReference; isVisible?: boolean }
interface CollaborationRecord { _id?: string | { toString(): string }; title?: string; description?: string; requiredSkills?: unknown; techStack?: unknown; byUser?: OwnerReference; status?: string }
interface ListResponse<T> { success?: boolean; data?: T[] }
interface ProfileResponse { user?: { _id?: string | { toString(): string }; skills?: unknown; specializations?: unknown } }

function idString(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'toString' in value && typeof value.toString === 'function') {
    const id = value.toString();
    return id === '[object Object]' ? null : id;
  }
  return null;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json() as Promise<T>;
}

export const DashboardOverview: React.FC = () => {
  const { user } = useAuth();
  const [stats, setStats] = useState<DashboardStats>({
    activeProjects: 0,
    openCollaborations: 0,
    newApplications: 0,
    profileViews: 0,
  });
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [matchingSkills, setMatchingSkills] = useState<string[]>([]);
  const [recommendationState, setRecommendationState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [recommendationError, setRecommendationError] = useState('');
  const [statsLoading, setStatsLoading] = useState(true);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [statsError, setStatsError] = useState(false);
  const [notificationsError, setNotificationsError] = useState(false);

  useEffect(() => {
    let active = true;
    const loadRecommendations = async () => {
      try {
        const [profileData, projectsData, collaborationsData] = await Promise.all([
          fetchJson<ProfileResponse>('/api/auth/me', { credentials: 'include' }),
          fetchJson<ListResponse<ProjectRecord>>('/api/projects'),
          fetchJson<ListResponse<CollaborationRecord>>('/api/collaborations'),
        ]);
        if (!profileData.user || !Array.isArray(projectsData.data) || !Array.isArray(collaborationsData.data)) throw new Error('Recommendation response data was malformed.');
        const profile = profileData.user;
        const memberSkills = normalizeTags([
          ...(Array.isArray(profile.skills) ? profile.skills : []),
          ...(Array.isArray(profile.specializations) ? profile.specializations : []),
        ]);
        const memberId = idString(profile._id) ?? idString(user?._id);
        const candidates: Recommendation[] = [
          ...projectsData.data.flatMap((project): Recommendation[] => {
            const id = idString(project._id);
            if (!id || !project.title || project.isVisible !== true || (memberId && idString(project.byUser?._id) === memberId)) return [];
            const opportunitySkills = normalizeTags(project.techStack);
            const match = calculateMatchScore({ skillAlignment: { member: memberSkills.map((tag) => tag.key), opportunity: opportunitySkills.map((tag) => tag.key) } });
            if (!match.evidence.sharedSkills) return [];
            return [{ id, title: project.title, description: project.shortDescription || project.description || '', href: `/projects/${id}`, kind: 'Project', match, matchingSkills: opportunitySkills.filter((tag) => memberSkills.some((mine) => mine.key === tag.key)).map((tag) => tag.label) }];
          }),
          ...collaborationsData.data.flatMap((collaboration): Recommendation[] => {
            const id = idString(collaboration._id);
            if (!id || !collaboration.title || collaboration.status !== 'open' || (memberId && idString(collaboration.byUser?._id) === memberId)) return [];
            const opportunitySkills = normalizeTags([
              ...(Array.isArray(collaboration.requiredSkills) ? collaboration.requiredSkills : []),
              ...(Array.isArray(collaboration.techStack) ? collaboration.techStack : []),
            ]);
            const match = calculateMatchScore({ skillAlignment: { member: memberSkills.map((tag) => tag.key), opportunity: opportunitySkills.map((tag) => tag.key) } });
            if (!match.evidence.sharedSkills) return [];
            return [{ id, title: collaboration.title, description: collaboration.description || '', href: `/collaborate/${id}`, kind: 'Collaboration', match, matchingSkills: opportunitySkills.filter((tag) => memberSkills.some((mine) => mine.key === tag.key)).map((tag) => tag.label) }];
          }),
        ];
        const ranked = rankMatches(candidates, (item) => item.match, (item) => `${item.kind}:${item.id}`, (item) => item.match.evidence.sharedSkills).slice(0, 3).map(({ item }) => item);
        if (active) {
          setMatchingSkills(memberSkills.map((tag) => tag.label)); setRecommendations(ranked);
          setRecommendationState('ready');
        }
      } catch (error) {
        console.error('Error loading recommendations:', error);
        if (active) { setRecommendationError('We could not load recommendations. Please try again later.'); setRecommendationState('error'); }
      }
    };
    const loadStats = async () => {
      try {
        const data = await fetchJson<{ stats?: DashboardStats }>('/api/stats/dashboard');
        if (!data.stats || !active) throw new Error('Dashboard statistics response was malformed.');
        setStats(data.stats);
      } catch (error) { console.error('Error loading dashboard statistics:', error); if (active) setStatsError(true); }
      finally { if (active) setStatsLoading(false); }
    };
    const loadNotifications = async () => {
      try {
        const data = await fetchJson<{ data?: NotificationItem[] }>('/api/notifications');
        if (!Array.isArray(data.data) || !active) throw new Error('Notifications response was malformed.');
        setNotifications(data.data);
      } catch (error) { console.error('Error loading dashboard notifications:', error); if (active) setNotificationsError(true); }
      finally { if (active) setNotificationsLoading(false); }
    };
    void loadRecommendations(); void loadStats(); void loadNotifications();
    return () => { active = false; };
  }, [user?._id]);

  const getTimeElapsed = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMin = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMin / 60);

    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const recentActivities = notificationsLoading || notificationsError ? [] : notifications.slice(0, 4);

  return (
    <div className="space-y-8 font-sans text-[#091e22]">
      {/* Welcome Banner */}
      <ScrollReveal>
      <div className="flex justify-between items-center select-none">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight mb-1">
            Welcome Back, {user?.fullName.split(' ')[0] || 'Guild Member'}!
          </h1>
          <p className="text-xs text-[#5c7075]">Manage, monitor, and scale your open-source initiatives.</p>
        </div>
      </div>
      </ScrollReveal>

      {/* 1. Statistics Cards Row */}
      <ScrollReveal>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 select-none">
        {/* Card 1 */}
        <div className="border border-[#006655]/15 dark:border-[#00a88a]/20 bg-white rounded-3xl p-6 shadow-sm flex flex-col items-center justify-center text-center h-40">
          <div className="flex items-center gap-2 mb-1">
            <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.25 7.125C2.25 6.504 2.754 6 3.375 6h6c.621 0 1.125.504 1.125 1.125v3.75c0 .621-.504 1.125-1.125 1.125h-6a1.125 1.125 0 01-1.125-1.125v-3.75zM14.25 8.625c0-.621.504-1.125 1.125-1.125h5.25c.621 0 1.125.504 1.125 1.125v8.25c0 .621-.504 1.125-1.125 1.125h-5.25a1.125 1.125 0 01-1.125-1.125v-8.25zM3.75 16.125c0-.621.504-1.125 1.125-1.125h5.25c.621 0 1.125.504 1.125 1.125v2.25c0 .621-.504 1.125-1.125 1.125h-5.25a1.125 1.125 0 01-1.125-1.125v-2.25z" />
              </svg>
            </span>
            <span className="text-2xl font-extrabold leading-tight">{statsLoading ? '…' : statsError ? '—' : stats.activeProjects}</span>
          </div>
          <span className="text-[10px] font-bold text-[#5c7075] uppercase tracking-wider">Active Projects</span>
        </div>

        {/* Card 2 */}
        <div className="border border-[#006655]/15 dark:border-[#00a88a]/20 bg-white rounded-3xl p-6 shadow-sm flex flex-col items-center justify-center text-center h-40">
          <div className="flex items-center gap-2 mb-1">
            <span className="w-9 h-9 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z" />
              </svg>
            </span>
            <span className="text-2xl font-extrabold leading-tight">{statsLoading ? '…' : statsError ? '—' : stats.openCollaborations}</span>
          </div>
          <span className="text-[10px] font-bold text-[#5c7075] uppercase tracking-wider">Open Collaborations</span>
        </div>

        {/* Card 3 */}
        <div className="border border-[#006655]/15 dark:border-[#00a88a]/20 bg-white rounded-3xl p-6 shadow-sm flex flex-col items-center justify-center text-center h-40">
          <div className="flex items-center gap-2 mb-1">
            <span className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
            </span>
            <span className="text-2xl font-extrabold leading-tight">{statsLoading ? '…' : statsError ? '—' : stats.newApplications}</span>
          </div>
          <span className="text-[10px] font-bold text-[#5c7075] uppercase tracking-wider">Pending Applications</span>
        </div>

        {/* Card 4 */}
        <div className="border border-[#006655]/15 dark:border-[#00a88a]/20 bg-white rounded-3xl p-6 shadow-sm flex flex-col items-center justify-center text-center h-40">
          <div className="flex items-center gap-2 mb-1">
            <span className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
              </svg>
            </span>
            <span className="text-2xl font-extrabold leading-tight">{statsLoading ? '…' : statsError ? '—' : stats.profileViews}</span>
          </div>
          <span className="text-[10px] font-bold text-[#5c7075] uppercase tracking-wider">Total Project Views</span>
        </div>
      </div>
      </ScrollReveal>

      {/* 2. Recent Activity */}
      <ScrollReveal>
        <section className="rounded-3xl border border-[#006655]/15 bg-white p-6 shadow-sm dark:border-[#00a88a]/20">
          <div className="mb-5 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-extrabold">Picked for your skills</h2>
              <p className="mt-1 text-xs text-[#5c7075]">Projects and open teams that match your profile.</p>
            </div>
            <Link to="/dashboard/settings" className="text-xs font-semibold text-[#006655] hover:underline">Edit skills</Link>
          </div>
          {recommendationState === 'loading' ? (
            <p className="py-6 text-center text-xs text-[#5c7075]">Loading recommendations…</p>
          ) : recommendationState === 'error' ? (
            <p role="status" className="py-6 text-center text-xs text-rose-700">{recommendationError}</p>
          ) : recommendations.length ? (
            <div className="grid gap-4 md:grid-cols-3">
              {recommendations.map((item) => (
                <Link key={`${item.kind}-${item.id}`} to={item.href} className="rounded-2xl border border-slate-200 p-4 transition hover:border-[#006655]/40 hover:shadow-sm">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#006655]">{item.kind} · {item.match.scorePercent}% match</span>
                  <h3 className="mt-2 line-clamp-1 text-sm font-bold">{item.title}</h3>
                  <p className="mt-1 line-clamp-2 min-h-9 text-xs text-[#5c7075]">{item.description}</p>
                  <p className="mt-2 text-[10px] text-[#5c7075]">Data coverage: {item.match.dataCoveragePercent}%</p>
                  {item.match.qualifiesForStrongLabel && <span className="mt-2 inline-block rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-800">Strong match</span>}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {item.matchingSkills.map((skill) => <span key={skill} className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">{skill}</span>)}
                  </div>
                </Link>
              ))}
            </div>
          ) : matchingSkills.length ? (
            <p className="py-6 text-center text-xs text-[#5c7075]">No matching opportunities yet. Check back as new projects and teams are posted.</p>
          ) : (
            <p className="py-6 text-center text-xs text-[#5c7075]">Add skills to your profile to get project and team matches.</p>
          )}
        </section>
      </ScrollReveal>

      {/* 3. Recent Activity */}
      <div className="flex flex-col gap-6">
          <ScrollReveal>
          <div className="bg-white border border-[#006655]/15 dark:border-[#00a88a]/20 rounded-3xl p-6 shadow-sm">
            <div className="flex justify-between items-center mb-6 select-none">
              <h3 className="font-extrabold text-base">Recent Activity</h3>
              <Link to="/dashboard/activity" className="text-[#006655] hover:underline text-xs font-semibold">View All</Link>
            </div>

            {/* Activity Timeline List */}
            <div className="space-y-6">
              {notificationsLoading ? <p className="text-xs text-[#5c7075]">Loading activity…</p> : notificationsError ? <p role="status" className="text-xs text-rose-700">Recent activity could not be loaded.</p> : recentActivities.length > 0 ? (
                recentActivities.map((act) => (
                  <div key={act._id} className="flex items-start gap-4">
                    <div className="w-8 h-8 rounded-xl bg-[#006655]/10 text-[#006655] border border-[#006655]/20 flex items-center justify-center shrink-0 select-none">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                      </svg>
                    </div>
                    <div className="flex-grow min-w-0">
                      <div className="flex justify-between items-center mb-1">
                        <span className="font-bold text-xs text-[#091e22] truncate pr-2">
                          {act.title}
                        </span>
                        <span className="text-[10px] text-slate-400 font-semibold select-none shrink-0">
                          {getTimeElapsed(act.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-[#5c7075] leading-relaxed">
                        {act.message}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <div className="py-8 text-center select-none">
                  <p className="text-xs text-slate-400 font-semibold">No recent activity logged in your account.</p>
                </div>
              )}
            </div>

            {/* View Full History redirect link */}
            <Link to="/dashboard/activity" className="w-full text-center border border-[#006655]/15 dark:border-[#00a88a]/20 py-2.5 rounded-xl text-xs text-slate-500 font-semibold bg-slate-50/30 hover:bg-slate-50 transition-colors mt-8 select-none block">
              View Activity Feed
            </Link>
          </div>
          </ScrollReveal>
        </div>

    </div>
  );
};

export default DashboardOverview;
