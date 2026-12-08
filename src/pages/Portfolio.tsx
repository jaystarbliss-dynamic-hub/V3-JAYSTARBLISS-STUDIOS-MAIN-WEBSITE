import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  collection,
  query,
  getDocs,
  doc,
  updateDoc,
  increment,
} from 'firebase/firestore';
import { getAllClientDatabases } from '../lib/firebase';
import MainLayout from '../components/layout/MainLayout';
import SEO from '../components/ui/SEO';
import {
  ExternalLink,
  X,
  Search,
  Play,
  ChevronLeft,
  ChevronRight,
  Heart,
  GitBranch,
  Globe,
  Maximize2,
  Minimize2,
  RotateCcw,
  Share2,
  Gamepad2,
  Briefcase,
  GraduationCap,
  ArrowLeft,
  Eye,
  Code2,
} from 'lucide-react';
import DOMPurify from 'dompurify';
import { CardSkeleton } from '../components/ui/Skeleton';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CODING_LAB_CONFIG } from '../config/codingLabConfig';
import { useToast } from '../contexts/ToastContext';
import { PortfolioIntroOverlay } from '../components/portfolio/PortfolioIntroOverlay';

export interface ShowcaseProjectItem {
  id: string;
  _collection: 'portfolio' | 'kidsProjects';
  title: string;
  slug?: string;
  creatorType: 'STUDENT' | 'ORGANISATION';
  creatorName: string;
  studentAge?: string;
  studentType?: 'PRIVATE_STUDENT' | 'SCHOOL_STUDENT' | '';
  schoolName?: string;
  client?: string;
  category: string;
  techStack?: string;
  description: string;
  featuredImage: string;
  heroImage: string;
  embedUrl?: string;
  liveUrl?: string;
  githubUrl?: string;
  status: string;
  isFeatured: boolean;
  featuredInHero: boolean;
  heroOrder: number;
  likes: number;
  createdAt?: string;
  updatedAt?: string;
}

const LIKED_STORAGE_KEY = 'jdi_liked_showcase_projects_v1';

function getLikedProjectIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(LIKED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveLikedProjectIds(set: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LIKED_STORAGE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

function normalizeShowcaseProject(
  id: string,
  raw: Record<string, any>,
  sourceCollection: 'portfolio' | 'kidsProjects'
): ShowcaseProjectItem {
  const isStudent =
    sourceCollection === 'kidsProjects' ||
    raw.portfolioType === 'STUDENT_WORK' ||
    raw.portfolioType === 'KIDS_CORNER' ||
    raw.creatorType === 'STUDENT';

  const rawCreator = String(
    raw.studentName || raw.creatorName || raw.creator || raw.client || ''
  ).trim();

  // Extract embedded "(Age 11)" if stored inside creator string
  let parsedAge = String(raw.studentAge || raw.creatorAge || '').trim();
  let cleanCreator = rawCreator;
  const ageMatch = rawCreator.match(/\(Age\s*([^)]+)\)/i);
  if (ageMatch) {
    if (!parsedAge) parsedAge = ageMatch[1].trim();
    cleanCreator = rawCreator.replace(/\(Age\s*[^)]+\)/i, '').trim();
  }

  const coverImg = String(raw.featuredImage || raw.imageUrl || raw.heroImage || '').trim();
  const bannerImg = String(raw.heroImage || raw.featuredImage || raw.imageUrl || '').trim();

  let studentType: 'PRIVATE_STUDENT' | 'SCHOOL_STUDENT' | '' = '';
  const rawStType = String(raw.studentType || '').toUpperCase();
  if (rawStType.includes('PRIVATE')) studentType = 'PRIVATE_STUDENT';
  else if (rawStType.includes('SCHOOL')) studentType = 'SCHOOL_STUDENT';
  else if (raw.schoolName) studentType = 'SCHOOL_STUDENT';

  return {
    id,
    _collection: sourceCollection,
    title: String(raw.title || 'Untitled Project').trim(),
    slug: raw.slug ? String(raw.slug) : undefined,
    creatorType: isStudent ? 'STUDENT' : 'ORGANISATION',
    creatorName:
      cleanCreator || (isStudent ? 'Jaystarbliss Student' : 'Jaystarbliss Studios'),
    studentAge: parsedAge || undefined,
    studentType,
    schoolName: raw.schoolName ? String(raw.schoolName).trim() : undefined,
    client: raw.client ? String(raw.client).trim() : undefined,
    category: String(
      raw.category || (isStudent ? 'Interactive Project' : 'Digital Platform')
    ).trim(),
    techStack: raw.techStack ? String(raw.techStack).trim() : undefined,
    description: String(raw.description || '').trim(),
    featuredImage: coverImg,
    heroImage: bannerImg,
    embedUrl: raw.embedUrl ? String(raw.embedUrl).trim() : undefined,
    liveUrl: raw.liveUrl ? String(raw.liveUrl).trim() : undefined,
    githubUrl: raw.githubUrl ? String(raw.githubUrl).trim() : undefined,
    status: String(raw.status || 'PUBLISHED').toUpperCase(),
    isFeatured: Boolean(raw.isFeatured || raw.featured || raw.featuredInHero),
    featuredInHero: Boolean(raw.featuredInHero || raw.isFeatured || raw.featured),
    heroOrder: Number.isFinite(Number(raw.heroOrder)) ? Number(raw.heroOrder) : 99,
    likes: Math.max(0, Number(raw.likes || 0)),
    createdAt: raw.createdAt ? String(raw.createdAt) : undefined,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
  };
}

function formatCreatorSubtitle(project: ShowcaseProjectItem): string {
  const parts: string[] = [];
  if (project.creatorType === 'STUDENT') {
    parts.push(`By ${project.creatorName}`);
    if (project.studentAge) {
      const ageLabel = /^\d+$/.test(project.studentAge)
        ? `${project.studentAge} yrs`
        : project.studentAge;
      parts.push(ageLabel);
    }
    if (project.studentType === 'PRIVATE_STUDENT') {
      parts.push('Private Student');
    } else if (project.studentType === 'SCHOOL_STUDENT') {
      parts.push(project.schoolName ? project.schoolName : 'School Student');
    } else if (project.schoolName) {
      parts.push(project.schoolName);
    }
  } else {
    parts.push(project.client ? `Client: ${project.client}` : `By ${project.creatorName}`);
    parts.push('Organisation Solution');
  }
  return parts.join(' • ');
}

const Portfolio: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [projects, setProjects] = useState<ShowcaseProjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<
    'ALL' | 'FEATURED' | 'STUDENT' | 'ORGANISATION'
  >(() => {
    const f = (searchParams.get('filter') || searchParams.get('tab') || '').toUpperCase();
    if (f.includes('STUDENT') || f.includes('KIDS')) return 'STUDENT';
    if (f.includes('ORG') || f.includes('CLIENT')) return 'ORGANISATION';
    if (f.includes('FEATURED')) return 'FEATURED';
    return 'ALL';
  });
  const [selectedCategory, setSelectedCategory] = useState('ALL');

  // Hero carousel index & intro curtain state
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroImageErrorId, setHeroImageErrorId] = useState<string | null>(null);
  const [showIntro, setShowIntro] = useState<boolean>(() => !searchParams.get('project'));
  const handleIntroComplete = useCallback(() => {
    setShowIntro(false);
  }, []);

  // Selected project for TwinTales-style detail view
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() =>
    searchParams.get('project')
  );
  const [showEmbeddedPreview, setShowEmbeddedPreview] = useState(true);
  const [isFullscreenPreview, setIsFullscreenPreview] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);

  // Liked project IDs persisted in localStorage + synced to Firestore
  const [likedIds, setLikedIds] = useState<Set<string>>(() => getLikedProjectIds());

  // Sync URL ?filter= and ?project= parameters
  useEffect(() => {
    const tabParam = (searchParams.get('tab') || '').toUpperCase();
    if (
      (tabParam === 'CODING_LAB' ||
        tabParam === 'CODING-LAB' ||
        tabParam === 'CODING_GAME' ||
        tabParam === 'CODING-GAME') &&
      CODING_LAB_CONFIG.enabled
    ) {
      navigate('/coding-game', { replace: true });
      return;
    }
    const projectParam = searchParams.get('project');
    setSelectedProjectId(projectParam || null);

    const filterParam = (searchParams.get('filter') || '').toUpperCase();
    if (filterParam === 'STUDENT') setActiveFilter('STUDENT');
    else if (filterParam === 'ORGANISATION') setActiveFilter('ORGANISATION');
    else if (filterParam === 'FEATURED') setActiveFilter('FEATURED');
  }, [searchParams, navigate]);

  // Fetch all real projects uploaded by Admin from `portfolio` and `kidsProjects` (NO DEMO DATA)
  useEffect(() => {
    let mounted = true;
    const fetchAllShowcaseProjects = async () => {
      try {
        setLoading(true);
        const dbs = getAllClientDatabases();
        const byId = new Map<string, ShowcaseProjectItem>();

        const syncProjectsState = () => {
          if (!mounted) return;
          const list = Array.from(byId.values()).sort((a, b) => {
            const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
            const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
            return dateB - dateA;
          });
          setProjects(list);
        };

        const fetchPromise = Promise.all(
          dbs.map(async (clientDb) => {
            try {
              const pSnap = await getDocs(query(collection(clientDb, 'portfolio')));
              let changed = false;
              pSnap.docs.forEach((d) => {
                if (!byId.has(d.id)) {
                  const item = normalizeShowcaseProject(d.id, d.data(), 'portfolio');
                  if (item.status === 'PUBLISHED') {
                    byId.set(d.id, item);
                    changed = true;
                  }
                }
              });
              if (changed) syncProjectsState();
            } catch {
              // ignore secondary db error
            }

            try {
              const kSnap = await getDocs(query(collection(clientDb, 'kidsProjects')));
              let changed = false;
              kSnap.docs.forEach((d) => {
                if (!byId.has(d.id)) {
                  const item = normalizeShowcaseProject(d.id, d.data(), 'kidsProjects');
                  if (item.status === 'PUBLISHED') {
                    byId.set(d.id, item);
                    changed = true;
                  }
                }
              });
              if (changed) syncProjectsState();
            } catch {
              // ignore secondary db error
            }
          })
        ).then(() => {
          syncProjectsState();
        });

        const timeoutPromise = new Promise<void>((resolve) => {
          window.setTimeout(resolve, 7500);
        });

        await Promise.race([fetchPromise, timeoutPromise]);
        syncProjectsState();
      } catch (err) {
        console.error('Error loading projects showcase:', err);
        if (mounted) setProjects([]);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    void fetchAllShowcaseProjects();
    return () => {
      mounted = false;
    };
  }, []);

  // Top 5–10 Hero Slideshow projects (admin-configured featuredInHero first, ordered by heroOrder, then latest projects with images)
  const heroSlides = useMemo(() => {
    const withImages = projects.filter((p) => Boolean(p.heroImage || p.featuredImage));
    const pool = withImages.length > 0 ? withImages : projects;
    const explicitHero = pool
      .filter((p) => p.featuredInHero || p.isFeatured)
      .sort((a, b) => a.heroOrder - b.heroOrder);

    if (explicitHero.length >= 5) {
      return explicitHero.slice(0, 10);
    }

    const usedIds = new Set(explicitHero.map((p) => p.id));
    const remainder = pool.filter((p) => !usedIds.has(p.id));
    return [...explicitHero, ...remainder].slice(0, 10);
  }, [projects]);

  // Collect live showcase images for the intro trailer background reels
  const introReelImages = useMemo(
    () =>
      projects
        .flatMap((p) => [p.heroImage, p.featuredImage])
        .filter((url): url is string => Boolean(url))
        .slice(0, 10),
    [projects]
  );

  // Auto-advance TwinTales hero slideshow every 2.5s regardless of mouse hover
  useEffect(() => {
    if (heroSlides.length <= 1 || selectedProjectId || showIntro) return;
    const timer = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroSlides.length);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [heroSlides.length, selectedProjectId, showIntro]);

  const safeHeroIndex = heroSlides.length > 0 ? heroIndex % heroSlides.length : 0;
  const activeHeroProject = heroSlides[safeHeroIndex] || null;

  const openProjectDetail = useCallback(
    (project: ShowcaseProjectItem) => {
      setSelectedProjectId(project.id);
      setShowEmbeddedPreview(Boolean(project.embedUrl || project.liveUrl));
      setIsFullscreenPreview(false);
      const next = new URLSearchParams(searchParams);
      next.set('project', project.id);
      setSearchParams(next);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [searchParams, setSearchParams]
  );

  const closeProjectDetail = useCallback(() => {
    setSelectedProjectId(null);
    setIsFullscreenPreview(false);
    const next = new URLSearchParams(searchParams);
    next.delete('project');
    setSearchParams(next);
  }, [searchParams, setSearchParams]);

  const handleToggleLike = useCallback(
    async (project: ShowcaseProjectItem, e?: React.MouseEvent) => {
      if (e) {
        e.stopPropagation();
      }
      const alreadyLiked = likedIds.has(project.id);
      const delta = alreadyLiked ? -1 : 1;

      const nextLiked = new Set(likedIds);
      if (alreadyLiked) nextLiked.delete(project.id);
      else nextLiked.add(project.id);
      setLikedIds(nextLiked);
      saveLikedProjectIds(nextLiked);

      setProjects((prev) =>
        prev.map((p) =>
          p.id === project.id ? { ...p, likes: Math.max(0, p.likes + delta) } : p
        )
      );

      try {
        const dbs = getAllClientDatabases();
        await Promise.all(
          dbs.map((clientDb) =>
            updateDoc(doc(clientDb, project._collection, project.id), {
              likes: increment(delta),
              updatedAt: new Date().toISOString(),
            }).catch(() => null)
          )
        );
      } catch {
        // local state remains responsive
      }
    },
    [likedIds]
  );

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    projects.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, [projects]);

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      if (activeFilter === 'STUDENT' && p.creatorType !== 'STUDENT') return false;
      if (activeFilter === 'ORGANISATION' && p.creatorType !== 'ORGANISATION') return false;
      if (activeFilter === 'FEATURED' && !p.isFeatured && !p.featuredInHero) return false;

      if (
        selectedCategory !== 'ALL' &&
        p.category.toLowerCase() !== selectedCategory.toLowerCase()
      ) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = [
          p.title,
          p.creatorName,
          p.category,
          p.schoolName,
          p.client,
          p.techStack,
          p.description,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [projects, activeFilter, selectedCategory, searchQuery]);

  const featuredSectionProjects = useMemo(
    () => projects.filter((p) => p.isFeatured || p.featuredInHero),
    [projects]
  );
  const studentSectionProjects = useMemo(
    () => projects.filter((p) => p.creatorType === 'STUDENT'),
    [projects]
  );
  const orgSectionProjects = useMemo(
    () => projects.filter((p) => p.creatorType === 'ORGANISATION'),
    [projects]
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );

  // Reusable TwinTales-style Poster Card
  const renderPosterCard = (project: ShowcaseProjectItem) => {
    const isLiked = likedIds.has(project.id);
    const hasPreview = Boolean(project.embedUrl || project.liveUrl);

    return (
      <div
        key={project.id}
        onClick={() => openProjectDetail(project)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openProjectDetail(project);
          }
        }}
        className="group flex flex-col cursor-pointer select-none focus-visible:outline-none"
      >
        {/* Poster Thumbnail Box */}
        <div className="relative aspect-[3/4] w-full rounded-2xl overflow-hidden bg-[#111827] border border-slate-200/80 dark:border-white/10 shadow-md group-hover:shadow-xl group-hover:border-[#e11d48]/60 transition-all duration-300">
          {project.featuredImage ? (
            <img
              src={project.featuredImage}
              alt={project.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#0f172a] via-[#1e293b] to-[#090d16] flex flex-col items-center justify-center p-5 text-center">
              <div className="w-12 h-12 rounded-2xl bg-[#e11d48]/15 border border-[#e11d48]/30 text-[#e11d48] flex items-center justify-center mb-3">
                {project.creatorType === 'STUDENT' ? (
                  <Gamepad2 size={24} />
                ) : (
                  <Briefcase size={24} />
                )}
              </div>
              <span className="text-[11px] sm:text-sm font-extrabold text-white line-clamp-2">
                {project.title}
              </span>
              <span className="text-[8px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                {project.category}
              </span>
            </div>
          )}

          {/* Subtle Bottom Gradient Scrim on Poster */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent opacity-75 group-hover:opacity-90 transition-opacity" />

          {/* Top-Left TwinTales Badges (e.g. FEATURED / STUDENT / ORG) */}
          <div className="absolute top-2 left-2 sm:top-2.5 sm:left-2.5 flex flex-wrap items-center gap-1 sm:gap-1.5 z-10">
            {project.isFeatured && (
              <span className="px-1.5 sm:px-2 py-0.5 rounded bg-[#e11d48] text-white text-[8px] sm:text-[10px] font-black uppercase tracking-wider shadow-sm">
                Featured
              </span>
            )}
            <span className="px-1.5 sm:px-2 py-0.5 rounded bg-black/75 backdrop-blur-md text-white text-[8px] sm:text-[10px] font-bold uppercase tracking-wider border border-white/15">
              {project.creatorType === 'STUDENT' ? 'Student' : 'Organisation'}
            </span>
          </div>

          {/* Top-Right Like Button */}
          <button
            type="button"
            onClick={(e) => handleToggleLike(project, e)}
            aria-label={`Like ${project.title}`}
            className={`absolute top-2 right-2 sm:top-2.5 sm:right-2.5 z-10 inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[11px] font-bold backdrop-blur-md transition-all cursor-pointer ${
              isLiked
                ? 'bg-[#e11d48] text-white shadow-sm'
                : 'bg-black/65 text-white/90 hover:bg-black/85 border border-white/15'
            }`}
          >
            <Heart size={10} className={isLiked ? 'fill-current' : ''} />
            {project.likes > 0 && <span className="tabular-nums">{project.likes}</span>}
          </button>

          {/* Center Hover Play / Explore Button */}
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 z-10">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-[#e11d48] text-white flex items-center justify-center shadow-xl shadow-black/50 transform scale-90 group-hover:scale-100 transition-transform">
              {hasPreview ? <Play size={18} className="fill-current ml-0.5" /> : <Eye size={18} />}
            </div>
          </div>

          {/* Bottom-Left Category Tag inside Poster */}
          <div className="absolute bottom-2 left-2 right-2 sm:bottom-2.5 sm:left-2.5 sm:right-2.5 flex items-center justify-between gap-1.5 sm:gap-2 text-[9px] sm:text-[11px] text-slate-200 font-semibold z-10">
            <span className="truncate">{project.category}</span>
            {project.githubUrl && (
              <span title="GitHub Source Available" className="inline-flex shrink-0">
                <GitBranch size={12} className="text-white/80" />
              </span>
            )}
          </div>
        </div>

        {/* TwinTales-Style Unboxed Title & Metadata Below Poster */}
        <div className="pt-2 sm:pt-2.5 px-0.5">
          <h4 className="text-[11px] sm:text-[15px] font-extrabold text-slate-900 dark:text-white truncate group-hover:text-[#e11d48] transition-colors">
            {project.title}
          </h4>
          <p className="text-[9px] sm:text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {formatCreatorSubtitle(project)}
          </p>
        </div>
      </div>
    );
  };

  return (
    <MainLayout>
      <SEO
        title={
          selectedProject
            ? `${selectedProject.title} — Our Projects | Jaystarbliss Studios`
            : 'Our Projects & Coding Game | Jaystarbliss Studios'
        }
        description="Explore real interactive student creations, enterprise organisation solutions, and play 20 free 3D levels in our Coding Game."
      />

      {/* ===================================================================== */}
      {/* VIEW A: TWINTALES-STYLE PROJECT DETAIL VIEW (SCREENSHOT 4 STYLE)      */}
      {/* ===================================================================== */}
      {selectedProject ? (
        <div className="min-h-screen bg-[#090d16] text-white pb-20">
          {/* Top Cinematic Backdrop Banner */}
          <div className="relative pt-24 pb-12 md:pt-28 md:pb-16 overflow-hidden border-b border-white/10">
            {/* Backdrop Image + TwinTales Gradient Scrim */}
            <div className="absolute inset-0 pointer-events-none">
              {(selectedProject.heroImage || selectedProject.featuredImage) && (
                <img
                  src={selectedProject.heroImage || selectedProject.featuredImage}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover opacity-35 scale-105 blur-[2px]"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#090d16] via-[#090d16]/85 to-[#090d16]/50" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#090d16] via-[#090d16]/75 to-transparent" />
            </div>

            <div className="relative z-10 container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl">
              {/* Top Back Bar */}
              <div className="flex items-center justify-between gap-2 sm:gap-4 mb-5 sm:mb-8">
                <button
                  type="button"
                  onClick={closeProjectDetail}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl bg-white/10 hover:bg-white/15 text-white text-[10px] sm:text-xs font-bold backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={13} />
                  <span>Back to Showcase</span>
                </button>

                {CODING_LAB_CONFIG.enabled && (
                  <Link
                    to="/coding-game"
                    className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl bg-white/10 hover:bg-[#e11d48] text-white text-[10px] sm:text-xs font-bold backdrop-blur-md border border-white/10 transition-colors"
                  >
                    <Gamepad2 size={13} />
                    <span>Coding Game (20 Free Levels)</span>
                  </Link>
                )}
              </div>

              {/* TwinTales One-Piece-Style Poster + Details Split */}
              <div className="flex flex-col md:flex-row items-start gap-5 sm:gap-8 lg:gap-10">
                {/* Left Poster Card */}
                <div className="w-36 sm:w-56 md:w-64 shrink-0 aspect-[3/4] rounded-2xl overflow-hidden bg-slate-900 border border-white/15 shadow-2xl">
                  {selectedProject.featuredImage ? (
                    <img
                      src={selectedProject.featuredImage}
                      alt={selectedProject.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-4 sm:p-6 text-center bg-gradient-to-br from-slate-900 to-slate-950">
                      <Code2 size={36} className="text-[#e11d48] mb-2 sm:mb-3" />
                      <span className="text-xs sm:text-base font-extrabold text-white">
                        {selectedProject.title}
                      </span>
                    </div>
                  )}
                </div>

                {/* Right Details Column */}
                <div className="flex-1 min-w-0 space-y-3 sm:space-y-5">
                  <div>
                    <div className="text-[9px] sm:text-xs font-extrabold uppercase tracking-[0.16em] text-[#e11d48] mb-1">
                      {selectedProject.creatorType === 'STUDENT'
                        ? `STUDENT SHOWCASE · ${selectedProject.category}`
                        : `ORGANISATION SOLUTION · ${selectedProject.category}`}
                    </div>
                    <h1 className="text-lg sm:text-5xl font-black tracking-tight text-white leading-tight">
                      {selectedProject.title}
                    </h1>
                  </div>

                  {/* Metadata Strip with Dot Separators */}
                  <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1.5 text-[10px] sm:text-sm font-semibold text-slate-300">
                    <span className="inline-flex items-center gap-1 text-[#e11d48] font-extrabold">
                      <Heart
                        size={12}
                        className={likedIds.has(selectedProject.id) ? 'fill-current' : ''}
                      />
                      <span className="tabular-nums">{selectedProject.likes} Likes</span>
                    </span>
                    <span className="text-slate-600">•</span>
                    <span className="text-white font-bold">
                      {selectedProject.creatorType === 'STUDENT'
                        ? `Created by ${selectedProject.creatorName}`
                        : selectedProject.client
                          ? `Client: ${selectedProject.client}`
                          : `Engineered by ${selectedProject.creatorName}`}
                    </span>
                    {selectedProject.studentAge && (
                      <>
                        <span className="text-slate-600">•</span>
                        <span className="px-2 py-0.5 rounded bg-white/10 text-white text-[9px] sm:text-xs font-bold">
                          {/^\d+$/.test(selectedProject.studentAge)
                            ? `${selectedProject.studentAge} Years Old`
                            : selectedProject.studentAge}
                        </span>
                      </>
                    )}
                    {selectedProject.studentType === 'PRIVATE_STUDENT' && (
                      <>
                        <span className="text-slate-600">•</span>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[9px] sm:text-xs font-bold">
                          Private Student
                        </span>
                      </>
                    )}
                    {selectedProject.studentType === 'SCHOOL_STUDENT' && (
                      <>
                        <span className="text-slate-600">•</span>
                        <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[9px] sm:text-xs font-bold">
                          School Student
                          {selectedProject.schoolName ? ` · ${selectedProject.schoolName}` : ''}
                        </span>
                      </>
                    )}
                  </div>

                  {/* Full Description */}
                  {selectedProject.description ? (
                    <div
                      className="text-slate-300 text-[11px] sm:text-base leading-relaxed max-w-3xl quill-content"
                      dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(selectedProject.description),
                      }}
                    />
                  ) : (
                    <p className="text-slate-400 text-[11px] sm:text-sm">
                      Interactive project published on the Jaystarbliss Studios showcase. Use the controls below to preview the project directly on this page or open the live website.
                    </p>
                  )}

                  {/* 3-Column Structured Metadata (TwinTales Genres / Studio / Director style) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-6 pt-2.5 sm:pt-3 pb-1.5 sm:pb-2 border-t border-white/10 max-w-3xl">
                    <div>
                      <div className="text-[9px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-0.5 sm:mb-1">
                        Category &amp; Stack
                      </div>
                      <div className="text-[11px] sm:text-sm font-bold text-white">
                        {selectedProject.category}
                        {selectedProject.techStack ? ` · ${selectedProject.techStack}` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-0.5 sm:mb-1">
                        Creator
                      </div>
                      <div className="text-[11px] sm:text-sm font-bold text-white">
                        {selectedProject.creatorName}
                        {selectedProject.studentAge
                          ? ` (${/^\d+$/.test(selectedProject.studentAge) ? `Age ${selectedProject.studentAge}` : selectedProject.studentAge})`
                          : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-0.5 sm:mb-1">
                        Track / Affiliation
                      </div>
                      <div className="text-[11px] sm:text-sm font-bold text-white">
                        {selectedProject.creatorType === 'STUDENT'
                          ? selectedProject.studentType === 'PRIVATE_STUDENT'
                            ? 'Private Student Programme'
                            : selectedProject.schoolName || 'Partner School Programme'
                          : selectedProject.client || 'Jaystarbliss Enterprise Studio'}
                      </div>
                    </div>
                  </div>

                  {/* Interactive Action Buttons Row */}
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3 pt-1 sm:pt-2">
                    {(selectedProject.embedUrl || selectedProject.liveUrl) && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowEmbeddedPreview(true);
                          const el = document.getElementById('project-live-preview-stage');
                          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="inline-flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 sm:px-5 sm:py-3 rounded-lg sm:rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white text-[10px] sm:text-sm font-extrabold shadow-lg shadow-[#e11d48]/25 transition-all cursor-pointer"
                      >
                        <Play size={13} className="fill-current" />
                        <span>Preview on Page</span>
                      </button>
                    )}

                    {(selectedProject.liveUrl || selectedProject.embedUrl) && (
                      <a
                        href={selectedProject.liveUrl || selectedProject.embedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 sm:px-5 sm:py-3 rounded-lg sm:rounded-xl bg-white/10 hover:bg-white/20 text-white text-[10px] sm:text-sm font-bold border border-white/15 transition-colors"
                      >
                        <Globe size={13} />
                        <span>Visit Live Website</span>
                        <ExternalLink size={11} />
                      </a>
                    )}

                    {selectedProject.githubUrl && (
                      <a
                        href={selectedProject.githubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 sm:px-5 sm:py-3 rounded-lg sm:rounded-xl bg-white/10 hover:bg-white/20 text-white text-[10px] sm:text-sm font-bold border border-white/15 transition-colors"
                      >
                        <GitBranch size={13} />
                        <span>Source Code</span>
                        <ExternalLink size={11} />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={(e) => handleToggleLike(selectedProject, e)}
                      className={`inline-flex items-center gap-1.5 sm:gap-2 px-2.5 py-1.5 sm:px-4 sm:py-3 rounded-lg sm:rounded-xl text-[10px] sm:text-sm font-bold border transition-all cursor-pointer ${
                        likedIds.has(selectedProject.id)
                          ? 'bg-[#e11d48]/20 border-[#e11d48] text-[#fb7185]'
                          : 'bg-white/5 hover:bg-white/10 border-white/15 text-white'
                      }`}
                    >
                      <Heart
                        size={13}
                        className={likedIds.has(selectedProject.id) ? 'fill-current' : ''}
                      />
                      <span>
                        {likedIds.has(selectedProject.id) ? 'Liked' : 'Like'} (
                        {selectedProject.likes})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const shareUrl = `${window.location.origin}/portfolio?project=${selectedProject.id}`;
                        navigator.clipboard?.writeText(shareUrl);
                        toast.success('Project link copied to clipboard!');
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:px-4 sm:py-3 rounded-lg sm:rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 text-[10px] sm:text-sm font-bold border border-white/15 transition-colors cursor-pointer"
                    >
                      <Share2 size={13} />
                      <span>Share</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Embedded Interactive Live Preview Sandbox on the Same Page */}
          <div
            id="project-live-preview-stage"
            className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl pt-10 space-y-12"
          >
            {(selectedProject.embedUrl || selectedProject.liveUrl) && showEmbeddedPreview && (
              <div
                className={`${
                  isFullscreenPreview
                    ? 'fixed inset-0 z-50 bg-black p-3 sm:p-6 flex flex-col'
                    : 'rounded-2xl overflow-hidden bg-[#0f172a] border border-white/15 shadow-2xl'
                }`}
              >
                {/* Sandbox Top Bar */}
                <div className="px-4 py-3 bg-[#111827] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#e11d48]" />
                    <span className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Interactive Live Preview — {selectedProject.title}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIframeKey((k) => k + 1)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                      title="Reload Live Preview"
                    >
                      <RotateCcw size={13} />
                      <span>Reload</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsFullscreenPreview((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                    >
                      {isFullscreenPreview ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                      <span>{isFullscreenPreview ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                    </button>

                    {(selectedProject.liveUrl || selectedProject.embedUrl) && (
                      <a
                        href={selectedProject.liveUrl || selectedProject.embedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#e11d48] hover:bg-[#be123c] text-xs font-bold text-white transition-colors"
                      >
                        <span>Open Direct Website</span>
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>

                {/* Embedded Iframe Viewport */}
                <div
                  className={`relative w-full bg-black ${
                    isFullscreenPreview ? 'flex-1' : 'aspect-[16/10] max-h-[680px]'
                  }`}
                >
                  <iframe
                    key={`${selectedProject.id}-${iframeKey}`}
                    src={selectedProject.embedUrl || selectedProject.liveUrl}
                    title={selectedProject.title}
                    allowFullScreen
                    className="w-full h-full border-0 bg-white"
                  />
                </div>
              </div>
            )}

            {/* TwinTales Screenshot 4 Style Horizontal Related Projects List */}
            {projects.length > 1 && (
              <div className="space-y-4 pt-4 border-t border-white/10">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs sm:text-xl font-extrabold text-white tracking-tight">
                    More Projects in Our Showcase
                  </h2>
                  <button
                    type="button"
                    onClick={closeProjectDetail}
                    className="text-[10px] sm:text-xs font-bold text-[#e11d48] hover:underline cursor-pointer"
                  >
                    View Full Catalog
                  </button>
                </div>

                <div className="divide-y divide-white/10 border-t border-b border-white/10">
                  {projects
                    .filter((p) => p.id !== selectedProject.id)
                    .slice(0, 8)
                    .map((rel) => (
                      <div
                        key={rel.id}
                        onClick={() => openProjectDetail(rel)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openProjectDetail(rel);
                          }
                        }}
                        className="py-2.5 sm:py-3.5 px-2 flex items-center justify-between gap-3 sm:gap-4 hover:bg-white/5 transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                          <div className="w-10 h-14 sm:w-12 sm:h-16 rounded-lg overflow-hidden bg-slate-900 border border-white/10 shrink-0">
                            {rel.featuredImage ? (
                              <img
                                src={rel.featuredImage}
                                alt={rel.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#e11d48]">
                                <Code2 size={16} />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[8px] sm:text-[10px] font-extrabold uppercase tracking-wider text-[#e11d48]">
                              {rel.creatorType === 'STUDENT'
                                ? 'STUDENT CREATION'
                                : 'ORGANISATION SOLUTION'}{' '}
                              · {rel.category}
                            </div>
                            <h3 className="text-xs sm:text-base font-extrabold text-white group-hover:text-[#e11d48] transition-colors truncate">
                              {rel.title}
                            </h3>
                            <p className="text-[10px] sm:text-xs text-slate-400 truncate">
                              {formatCreatorSubtitle(rel)} · ♥ {rel.likes}
                            </p>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-bold text-[#e11d48] shrink-0">
                          <Eye size={13} />
                          <span className="hidden sm:inline">Explore Project</span>
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* =================================================================== */
        /* VIEW B: TWINTALES HERO SLIDESHOW + POSTER CATALOG SECTIONS          */
        /* =================================================================== */
        <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-white pb-20">
          {showIntro && (
            <PortfolioIntroOverlay
              reelImages={introReelImages}
              isDataReady={!loading}
              onComplete={handleIntroComplete}
            />
          )}

          {/* 1. TWINTALES-STYLE FULL-BLEED HERO SLIDESHOW (TOP 5–10 PROJECTS) */}
          <section
            className={`relative w-full bg-[#090d16] text-white overflow-hidden flex items-end border-b border-slate-800/80 ${
              activeHeroProject || loading ? 'min-h-[100dvh]' : 'min-h-[380px] sm:min-h-[440px]'
            }`}
          >
            {activeHeroProject ? (
              <>
                {/* Clickable Background Banner Image */}
                <div
                  onClick={() => openProjectDetail(activeHeroProject)}
                  role="button"
                  tabIndex={-1}
                  aria-label={`Open ${activeHeroProject.title}`}
                  className="absolute inset-0 cursor-pointer"
                >
                  {(activeHeroProject.heroImage || activeHeroProject.featuredImage) &&
                  heroImageErrorId !== activeHeroProject.id ? (
                    <img
                      key={activeHeroProject.id}
                      src={activeHeroProject.heroImage || activeHeroProject.featuredImage}
                      alt={activeHeroProject.title}
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImageErrorId(activeHeroProject.id)}
                      className="w-full h-full object-cover object-center opacity-85 transition-all duration-700"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-[#0f172a] via-[#1e293b] to-[#090d16]" />
                  )}
                  {/* Lighter Cinematic Gradient Scrims */}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#090d16]/80 via-[#090d16]/25 to-transparent" />
                  <div className="absolute inset-0 bg-gradient-to-r from-[#090d16]/65 via-[#090d16]/25 to-transparent" />
                </div>

                {/* Foreground Slide Details */}
                <div className="relative z-10 container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl pt-20 pb-6 sm:pt-28 sm:pb-12 w-full">
                  <div className="max-w-2xl space-y-2.5 sm:space-y-4">
                    {/* Oversized Bold Project Title */}
                    <h1
                      onClick={() => openProjectDetail(activeHeroProject)}
                      className="text-lg sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-[1.08] cursor-pointer hover:text-slate-100 transition-colors"
                    >
                      {activeHeroProject.title}
                    </h1>

                    {/* TwinTales Metadata Line with "|" Dividers */}
                    <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1 text-[10px] sm:text-sm font-semibold text-slate-200">
                      <span className="inline-flex items-center gap-1 sm:gap-1.5 text-white font-bold">
                        {activeHeroProject.creatorType === 'STUDENT' ? (
                          <GraduationCap size={13} className="text-[#e11d48] sm:w-4 sm:h-4" />
                        ) : (
                          <Briefcase size={13} className="text-[#e11d48] sm:w-4 sm:h-4" />
                        )}
                        <span>{formatCreatorSubtitle(activeHeroProject)}</span>
                      </span>
                      <span className="text-white/30">|</span>
                      <span className="text-slate-200">
                        {activeHeroProject.category}
                        {activeHeroProject.techStack ? `, ${activeHeroProject.techStack}` : ''}
                      </span>
                      {activeHeroProject.likes > 0 && (
                        <>
                          <span className="text-white/30">|</span>
                          <span className="inline-flex items-center gap-1 text-[#fb7185] font-bold">
                            <Heart size={11} className="fill-current" />
                            <span>{activeHeroProject.likes}</span>
                          </span>
                        </>
                      )}
                    </div>

                    {/* Primary CTA Row */}
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 pt-1 sm:pt-2">
                      <button
                        type="button"
                        onClick={() => openProjectDetail(activeHeroProject)}
                        className="inline-flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 sm:px-6 sm:py-3 rounded-lg sm:rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white text-[10px] sm:text-sm font-extrabold shadow-lg shadow-[#e11d48]/30 transition-all cursor-pointer"
                      >
                        <Play size={12} className="fill-current sm:w-4 sm:h-4" />
                        <span>Explore Project</span>
                      </button>

                      {(activeHeroProject.liveUrl || activeHeroProject.embedUrl) && (
                        <a
                          href={activeHeroProject.liveUrl || activeHeroProject.embedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 sm:px-5 sm:py-3 rounded-lg sm:rounded-xl bg-white/10 hover:bg-white/20 backdrop-blur-md text-white text-[10px] sm:text-sm font-bold border border-white/15 transition-colors"
                        >
                          <Globe size={12} className="sm:w-4 sm:h-4" />
                          <span>Live Website</span>
                        </a>
                      )}

                      {activeHeroProject.githubUrl && (
                        <a
                          href={activeHeroProject.githubUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 sm:px-4 sm:py-3 rounded-lg sm:rounded-xl bg-white/10 hover:bg-white/20 backdrop-blur-md text-white text-[10px] sm:text-sm font-bold border border-white/15 transition-colors"
                        >
                          <GitBranch size={12} className="sm:w-4 sm:h-4" />
                          <span>GitHub</span>
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Bottom Bar: Left Indicator Dots/Bars + Right Arrow Controls */}
                  <div className="flex items-center justify-between gap-4 mt-4 sm:mt-8 pt-1 sm:pt-2">
                    <div className="flex items-center gap-1.5 sm:gap-2" role="tablist" aria-label="Featured project slides">
                      {heroSlides.map((slide, idx) => {
                        const active = idx === safeHeroIndex;
                        return (
                          <button
                            key={slide.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-label={`Slide ${idx + 1}: ${slide.title}`}
                            onClick={() => setHeroIndex(idx)}
                            className={`h-1.5 sm:h-2 rounded-full transition-all cursor-pointer ${
                              active
                                ? 'w-5 sm:w-7 bg-[#e11d48]'
                                : 'w-1.5 sm:w-2 bg-white/35 hover:bg-white/65'
                            }`}
                          />
                        );
                      })}
                    </div>

                    {heroSlides.length > 1 && (
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <button
                          type="button"
                          aria-label="Previous featured project"
                          onClick={() =>
                            setHeroIndex(
                              (prev) => (prev - 1 + heroSlides.length) % heroSlides.length
                            )
                          }
                          className="w-7 h-7 sm:w-9 sm:h-9 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <ChevronLeft size={15} />
                        </button>
                        <button
                          type="button"
                          aria-label="Next featured project"
                          onClick={() =>
                            setHeroIndex((prev) => (prev + 1) % heroSlides.length)
                          }
                          className="w-7 h-7 sm:w-9 sm:h-9 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <ChevronRight size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : loading ? (
              /* Full-Viewport Shimmer Skeleton Hero While Showcase Slides Load */
              <div className="relative w-full min-h-[100dvh] flex items-end bg-gradient-to-br from-[#0f172a] via-[#111827] to-[#090d16]">
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_35%,rgba(225,29,72,0.14),transparent_55%)] pointer-events-none" />
                <div className="relative z-10 container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl pt-20 pb-8 sm:pt-28 sm:pb-14 w-full">
                  <div className="max-w-2xl space-y-3 sm:space-y-4 animate-pulse">
                    <div className="h-7 sm:h-12 w-3/4 rounded-xl bg-white/10" />
                    <div className="h-3.5 sm:h-4 w-1/2 rounded-lg bg-white/10" />
                    <div className="flex items-center gap-3 pt-2">
                      <div className="h-8 sm:h-11 w-28 sm:w-40 rounded-xl bg-[#e11d48]/50" />
                      <div className="h-8 sm:h-11 w-24 sm:w-32 rounded-xl bg-white/10" />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* Clean Ambient Header State When 0 Projects Are Uploaded Yet */
              <div className="relative z-10 container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl pt-24 pb-10 sm:pt-32 sm:pb-14 w-full">
                <div className="max-w-xl space-y-3">
                  {CODING_LAB_CONFIG.enabled && (
                    <Link
                      to="/coding-game"
                      className="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 py-2 sm:px-6 sm:py-3 rounded-lg sm:rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white text-[10px] sm:text-sm font-extrabold shadow-lg shadow-[#e11d48]/30 transition-all"
                    >
                      <Gamepad2 size={14} className="sm:w-4 sm:h-4" />
                      <span>Play Coding Game (20 Free Levels)</span>
                    </Link>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. FILTER BAR, SEARCH & CODING GAME LAUNCHER */}
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl pt-6 sm:pt-8 space-y-7 sm:space-y-10">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 pb-3 sm:pb-4 border-b border-slate-200 dark:border-white/10">
              {/* Left: Filter Switcher + Coding Game Action */}
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                {(
                  [
                    { id: 'ALL', label: `All Projects (${projects.length})` },
                    { id: 'FEATURED', label: 'Top Featured' },
                    { id: 'STUDENT', label: 'Student Creations' },
                    { id: 'ORGANISATION', label: 'Organisation Solutions' },
                  ] as const
                ).map((tab) => {
                  const active = activeFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveFilter(tab.id)}
                      className={`px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-extrabold transition-all cursor-pointer ${
                        active
                          ? 'bg-[#e11d48] text-white shadow-sm'
                          : 'bg-white dark:bg-white/5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 border border-slate-200 dark:border-white/10'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}

                {CODING_LAB_CONFIG.enabled && (
                  <Link
                    to="/coding-game"
                    className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl bg-slate-900 dark:bg-white/10 hover:bg-[#e11d48] dark:hover:bg-[#e11d48] text-white text-[10px] sm:text-xs font-extrabold transition-colors shadow-xs"
                  >
                    <Gamepad2 size={12} className="sm:w-3.5 sm:h-3.5" />
                    <span>Coding Game (20 Free Levels)</span>
                  </Link>
                )}
              </div>

              {/* Right: Search + Category Filter */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5">
                <div className="relative w-full sm:w-64">
                  <Search
                    size={13}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search project, creator, school..."
                    className="w-full pl-8 pr-8 py-1.5 sm:py-2 rounded-lg sm:rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-[11px] sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#e11d48]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                {availableCategories.length > 0 && (
                  <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    aria-label="Filter by project category"
                    className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-lg sm:rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-[10px] sm:text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#e11d48] cursor-pointer"
                  >
                    <option value="ALL">All Categories</option>
                    {availableCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* 3. CATALOG SECTIONS (TWINTALES SCREENSHOT 3 POSTER GRID STYLE) */}
            {loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <CardSkeleton key={n} />
                ))}
              </div>
            ) : projects.length === 0 ? (
              <div className="rounded-3xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 p-6 sm:p-12 text-center max-w-2xl mx-auto space-y-3 sm:space-y-4">
                <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-[#e11d48]/10 text-[#e11d48] flex items-center justify-center mx-auto">
                  <Code2 size={24} className="sm:w-7 sm:h-7" />
                </div>
                <h2 className="text-sm sm:text-xl font-extrabold text-slate-900 dark:text-white">
                  No Showcase Projects Uploaded Yet
                </h2>
                <p className="text-[10px] sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  Projects uploaded from the Admin Showcase Manager with a Cloudinary image will appear here automatically in the hero slideshow and catalog rows.
                </p>
                {CODING_LAB_CONFIG.enabled && (
                  <div className="pt-1 sm:pt-2">
                    <Link
                      to="/coding-game"
                      className="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-lg sm:rounded-xl bg-[#e11d48] hover:bg-[#be123c] text-white text-[10px] sm:text-xs font-extrabold transition-colors"
                    >
                      <Gamepad2 size={13} className="sm:w-4 sm:h-4" />
                      <span>Play Coding Game (20 Free Levels)</span>
                    </Link>
                  </div>
                )}
              </div>
            ) : activeFilter === 'ALL' && !searchQuery.trim() && selectedCategory === 'ALL' ? (
              <div className="space-y-8 sm:space-y-12">
                {/* Section 1: Featured / Top Projects */}
                {featuredSectionProjects.length > 0 && (
                  <section className="space-y-3 sm:space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
                        Featured Projects
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveFilter('FEATURED')}
                        className="text-[10px] sm:text-xs font-bold text-[#e11d48] hover:underline cursor-pointer"
                      >
                        View All
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-5">
                      {featuredSectionProjects.slice(0, 6).map(renderPosterCard)}
                    </div>
                  </section>
                )}

                {/* Section 2: Student Creations */}
                {studentSectionProjects.length > 0 && (
                  <section className="space-y-3 sm:space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
                        Student Creations
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveFilter('STUDENT')}
                        className="text-[10px] sm:text-xs font-bold text-[#e11d48] hover:underline cursor-pointer"
                      >
                        View All
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-5">
                      {studentSectionProjects.slice(0, 12).map(renderPosterCard)}
                    </div>
                  </section>
                )}

                {/* Section 3: Organisation Solutions */}
                {orgSectionProjects.length > 0 && (
                  <section className="space-y-3 sm:space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
                        Organisation Solutions
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveFilter('ORGANISATION')}
                        className="text-[10px] sm:text-xs font-bold text-[#e11d48] hover:underline cursor-pointer"
                      >
                        View All
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-5">
                      {orgSectionProjects.slice(0, 12).map(renderPosterCard)}
                    </div>
                  </section>
                )}

                {/* Section 4: Recently Added (All Uploaded Projects) */}
                <section className="space-y-3 sm:space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
                      Recently Added
                    </h2>
                    <span className="text-[10px] sm:text-xs font-bold text-slate-400">
                      {projects.length} {projects.length === 1 ? 'Project' : 'Projects'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-5">
                    {projects.map(renderPosterCard)}
                  </div>
                </section>
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="rounded-3xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 p-6 sm:p-12 text-center max-w-xl mx-auto space-y-2.5 sm:space-y-3">
                <h3 className="text-sm sm:text-lg font-extrabold text-slate-900 dark:text-white">
                  No Matching Projects
                </h3>
                <p className="text-[10px] sm:text-sm text-slate-500 dark:text-slate-400">
                  No projects match your current filter or search keywords.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFilter('ALL');
                    setSelectedCategory('ALL');
                    setSearchQuery('');
                  }}
                  className="px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl bg-[#e11d48] text-white text-[10px] sm:text-xs font-bold cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <section className="space-y-3 sm:space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
                    {activeFilter === 'STUDENT'
                      ? 'Student Creations'
                      : activeFilter === 'ORGANISATION'
                        ? 'Organisation Solutions'
                        : activeFilter === 'FEATURED'
                          ? 'Top Featured Projects'
                          : 'Matching Projects'}{' '}
                    ({filteredProjects.length})
                  </h2>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-5">
                  {filteredProjects.map(renderPosterCard)}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </MainLayout>
  );
};

export default Portfolio;
