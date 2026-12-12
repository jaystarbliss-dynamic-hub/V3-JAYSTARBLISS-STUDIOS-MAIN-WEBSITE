import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { doc, getDoc, setDoc, collection } from 'firebase/firestore';
import { db, getAllClientDatabases } from '../../lib/firebase';
import {
  ArrowLeft,
  Loader2,
  Gamepad2,
  Briefcase,
  GitBranch,
  Globe,
  SlidersHorizontal,
  GraduationCap,
} from 'lucide-react';
import RichTextEditor from '../../components/admin/RichTextEditor';
import PhotoUpload from '../../components/admin/PhotoUpload';

const presetIcons = ['gamepad', 'rocket', 'code', 'palette', 'cpu', 'terminal', 'layers'];

const AdminPortfolioForm: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEditing = Boolean(id);
  const [loading, setLoading] = useState(isEditing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targetCollection, setTargetCollection] = useState<'portfolio' | 'kidsProjects'>(
    'portfolio'
  );

  const [formData, setFormData] = useState({
    title: '',
    slug: '',
    portfolioType: 'STUDENT_WORK', // 'STUDENT_WORK' (Student Creation) or 'CLIENT_WORK' (Organisation Solution)
    client: '',
    studentName: '',
    studentAge: '',
    studentType: '' as '' | 'PRIVATE_STUDENT' | 'SCHOOL_STUDENT',
    schoolName: '',
    icon: 'gamepad',
    category: '',
    techStack: '',
    description: '',
    embedUrl: '',
    liveUrl: '',
    githubUrl: '',
    featuredImage: '',
    heroImage: '',
    status: 'PUBLISHED',
    isFeatured: false,
    featuredInHero: true,
    heroOrder: 1,
  });

  useEffect(() => {
    if (isEditing && id) {
      (async () => {
        try {
          const dbs = getAllClientDatabases();
          let data: any = null;
          let foundCollection: 'portfolio' | 'kidsProjects' = 'portfolio';
          for (const clientDb of dbs) {
            const snap = await getDoc(doc(clientDb, 'portfolio', id));
            if (snap.exists()) {
              data = snap.data();
              foundCollection = 'portfolio';
              break;
            }
            const kidsSnap = await getDoc(doc(clientDb, 'kidsProjects', id));
            if (kidsSnap.exists()) {
              const kd = kidsSnap.data();
              foundCollection = 'kidsProjects';
              data = {
                ...kd,
                portfolioType: 'STUDENT_WORK',
                studentName: kd.creator || kd.creatorName || kd.studentName || '',
                studentAge: kd.creatorAge ? String(kd.creatorAge) : kd.studentAge || '',
                featuredImage: kd.imageUrl || kd.featuredImage || '',
                heroImage: kd.heroImage || kd.imageUrl || kd.featuredImage || '',
                isFeatured: Boolean(kd.isFeatured || kd.featured),
                featuredInHero: Boolean(kd.featuredInHero ?? kd.isFeatured ?? kd.featured),
              };
              break;
            }
          }
          setTargetCollection(foundCollection);
          if (data) {
            setFormData({
              title: data.title || '',
              slug: data.slug || '',
              portfolioType: data.portfolioType || 'STUDENT_WORK',
              client: data.client || '',
              studentName: data.studentName || data.creatorName || data.creator || '',
              studentAge: data.studentAge ? String(data.studentAge) : '',
              studentType: data.studentType || '',
              schoolName: data.schoolName || '',
              icon: data.icon || 'gamepad',
              category: data.category || '',
              techStack: data.techStack || '',
              description: data.description || '',
              embedUrl: data.embedUrl || '',
              liveUrl: data.liveUrl || '',
              githubUrl: data.githubUrl || '',
              featuredImage: data.featuredImage || data.imageUrl || '',
              heroImage: data.heroImage || '',
              status: data.status || 'PUBLISHED',
              isFeatured: Boolean(data.isFeatured),
              featuredInHero: Boolean(data.featuredInHero ?? data.isFeatured),
              heroOrder: Number.isFinite(Number(data.heroOrder)) ? Number(data.heroOrder) : 1,
            });
          }
        } catch (err) {
          console.error(err);
          setError('Failed to load project details.');
        } finally {
          setLoading(false);
        }
      })();
    }
  }, [id, isEditing]);

  const handleChange = (e: any) => {
    const value =
      e.target.type === 'checkbox'
        ? e.target.checked
        : e.target.type === 'number'
          ? Number(e.target.value)
          : e.target.value;
    const name = e.target.name;

    if (name === 'title' && !isEditing) {
      const autoSlug = String(value)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '');
      setFormData((prev) => ({ ...prev, title: value, slug: autoSlug }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const dbs = getAllClientDatabases();
      const targetId = isEditing && id ? id : doc(collection(db, 'portfolio')).id;
      const now = new Date().toISOString();
      const isStudentWork =
        formData.portfolioType === 'STUDENT_WORK' || formData.portfolioType === 'KIDS_CORNER';

      const data: any = {
        ...formData,
        creatorType: isStudentWork ? 'STUDENT' : 'ORGANISATION',
        creatorName: isStudentWork ? formData.studentName : formData.client || 'Jaystarbliss Studios',
        creator: isStudentWork ? formData.studentName : formData.client || 'Jaystarbliss Studios',
        imageUrl: formData.featuredImage,
        heroImage: formData.heroImage || formData.featuredImage,
        isFeatured: Boolean(formData.isFeatured || formData.featuredInHero),
        featured: Boolean(formData.isFeatured || formData.featuredInHero),
        heroOrder: Number(formData.heroOrder) || 1,
        updatedAt: now,
        ...(isEditing ? {} : { createdAt: now, likes: 0 }),
      };

      const destCollection = isEditing ? targetCollection : 'portfolio';

      await Promise.all(
        dbs.map((clientDb) =>
          setDoc(doc(clientDb, destCollection, targetId), data, { merge: true }).catch(() => null)
        )
      );

      navigate('/admin/portfolio');
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to save project.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="p-16 flex justify-center items-center">
        <Loader2 className="animate-spin text-brand-red" size={32} />
      </div>
    );
  }

  const isKidsCorner =
    formData.portfolioType === 'STUDENT_WORK' || formData.portfolioType === 'KIDS_CORNER';

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/admin/portfolio"
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
        >
          <ArrowLeft size={16} />
          <span>Back to Our Projects Manager</span>
        </Link>
        <p className="text-xs text-slate-500">
          {isEditing
            ? 'Editing showcase project for Our Projects & Hero Slideshow.'
            : 'Publish a new student creation or organisation solution to Our Projects.'}
        </p>
      </div>

      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 rounded-xl text-sm font-medium border border-red-200 dark:border-red-800">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 dark:border-slate-800 rounded-2xl shadow-sm border border-gray-200 p-6 md:p-8 space-y-6"
      >
        {/* Creator Type Picker */}
        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-2">
            Project Creator Type *
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() =>
                setFormData({
                  ...formData,
                  portfolioType: 'STUDENT_WORK',
                  category: formData.category || 'Interactive Web App',
                })
              }
              className={`p-4 rounded-xl border-2 flex items-center gap-3 transition-all text-left cursor-pointer ${
                isKidsCorner
                  ? 'border-brand-red bg-brand-red/10 text-slate-900 dark:text-white shadow-sm'
                  : 'border-gray-200 dark:border-slate-800 hover:border-gray-300 text-gray-700 dark:text-gray-300'
              }`}
            >
              <GraduationCap
                className={isKidsCorner ? 'text-brand-red' : 'text-gray-400'}
                size={24}
              />
              <div>
                <div className="font-bold text-sm">Student Creation</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  Built by a child / student (Private or School Student)
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                setFormData({
                  ...formData,
                  portfolioType: 'CLIENT_WORK',
                  category: formData.category || 'Enterprise Platform',
                })
              }
              className={`p-4 rounded-xl border-2 flex items-center gap-3 transition-all text-left cursor-pointer ${
                !isKidsCorner
                  ? 'border-brand-red bg-brand-red/10 text-slate-900 dark:text-white shadow-sm'
                  : 'border-gray-200 dark:border-slate-800 hover:border-gray-300 text-gray-700 dark:text-gray-300'
              }`}
            >
              <Briefcase
                className={!isKidsCorner ? 'text-brand-red' : 'text-gray-400'}
                size={24}
              />
              <div>
                <div className="font-bold text-sm">Organisation Solution</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  Built by Jaystarbliss Studios or for an enterprise client
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Title, Category & Tech Stack */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1.5">
              Project / Solution Name *
            </label>
            <input
              type="text"
              name="title"
              required
              value={formData.title}
              onChange={handleChange}
              placeholder={
                isKidsCorner ? 'e.g. TwinTales, Galaxy Defender...' : 'e.g. School Innovation Portal...'
              }
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm focus:ring-2 focus:ring-brand-red"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1.5">
              Category
            </label>
            <input
              type="text"
              name="category"
              value={formData.category}
              onChange={handleChange}
              placeholder={
                isKidsCorner
                  ? 'e.g. Arcade Game, Web App, AI Tool'
                  : 'e.g. EdTech Platform, Enterprise Web'
              }
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm focus:ring-2 focus:ring-brand-red"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1.5">
              Tech Stack (Optional)
            </label>
            <input
              type="text"
              name="techStack"
              value={formData.techStack}
              onChange={handleChange}
              placeholder="e.g. React, TypeScript, Scratch, Python"
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm focus:ring-2 focus:ring-brand-red"
            />
          </div>
        </div>

        {/* Conditional Fields: Student Creator Details */}
        {isKidsCorner ? (
          <div className="bg-slate-50 dark:bg-slate-800/40 p-5 rounded-2xl border border-gray-200 dark:border-slate-700 space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
              <GraduationCap size={16} className="text-brand-red" /> Student Creator Details (Optional fields can be left blank)
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Student Name *
                </label>
                <input
                  type="text"
                  name="studentName"
                  value={formData.studentName}
                  onChange={handleChange}
                  placeholder="e.g. Zoe Aniebiet, David O."
                  className="w-full px-3.5 py-2 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Age / Years Old (Optional)
                </label>
                <input
                  type="text"
                  name="studentAge"
                  value={formData.studentAge}
                  onChange={handleChange}
                  placeholder="e.g. 11"
                  className="w-full px-3.5 py-2 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Student Type (Optional)
                </label>
                <select
                  name="studentType"
                  value={formData.studentType}
                  onChange={handleChange}
                  className="w-full px-3.5 py-2 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm font-semibold"
                >
                  <option value="">Not Specified</option>
                  <option value="PRIVATE_STUDENT">Private Student</option>
                  <option value="SCHOOL_STUDENT">School Student</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  School Name (Optional)
                </label>
                <input
                  type="text"
                  name="schoolName"
                  value={formData.schoolName}
                  onChange={handleChange}
                  placeholder="e.g. Grace High School"
                  className="w-full px-3.5 py-2 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm"
                />
              </div>
            </div>

            {/* Icon Selection */}
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                Project Theme Icon Tag
              </label>
              <div className="flex items-center gap-2 flex-wrap">
                {presetIcons.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setFormData({ ...formData, icon: ic })}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase transition-all cursor-pointer ${
                      formData.icon === ic
                        ? 'bg-brand-red text-white shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 border border-gray-200 dark:border-slate-700'
                    }`}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-slate-50 dark:bg-slate-800/40 p-5 rounded-2xl border border-gray-200 dark:border-slate-700 space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider">
              <Briefcase size={16} className="text-brand-red" /> Organisation / Client Details
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                Creator / Client Organization Name
              </label>
              <input
                type="text"
                name="client"
                value={formData.client}
                onChange={handleChange}
                placeholder="e.g. Jaystarbliss Studios, Ministry of Education, Partner Institution"
                className="w-full px-4 py-2 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm"
              />
            </div>
          </div>
        )}

        {/* Links: Live URL, Interactive On-Page Embed URL, and GitHub Source Code URL */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1.5 flex items-center gap-1.5">
              <Globe size={14} className="text-brand-red" />
              <span>Live Website / Project URL</span>
            </label>
            <input
              type="url"
              name="liveUrl"
              value={formData.liveUrl}
              onChange={handleChange}
              placeholder="https://example.com"
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1.5 flex items-center gap-1.5">
              <Gamepad2 size={14} className="text-brand-red" />
              <span>On-Page Preview / Embed URL</span>
            </label>
            <input
              type="url"
              name="embedUrl"
              value={formData.embedUrl}
              onChange={handleChange}
              placeholder="https://scratch.mit.edu/projects/.../embed or live app URL"
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1.5 flex items-center gap-1.5">
              <GitBranch size={14} className="text-brand-red" />
              <span>GitHub Source Code URL (Optional)</span>
            </label>
            <input
              type="url"
              name="githubUrl"
              value={formData.githubUrl}
              onChange={handleChange}
              placeholder="https://github.com/username/repo"
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm font-mono"
            />
          </div>
        </div>

        {/* Cloudinary Image Uploads: Poster Cover + Optional Wide Hero Banner */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <PhotoUpload
            label="Project Poster / Catalog Thumbnail (Cloudinary) *"
            value={formData.featuredImage}
            onChange={(url) => setFormData((prev) => ({ ...prev, featuredImage: url }))}
            helpText="Appears in the Our Projects catalog grid and project detail poster."
          />

          <PhotoUpload
            label="Wide Hero Slideshow Banner Image (Optional)"
            value={formData.heroImage}
            onChange={(url) => setFormData((prev) => ({ ...prev, heroImage: url }))}
            helpText="Used for the full-bleed Top 10 Hero Slideshow banner. Defaults to the poster photo if left blank."
          />
        </div>

        {/* Top 10 Hero Slideshow Configuration */}
        <div className="bg-red-50/50 dark:bg-red-950/20 p-5 rounded-2xl border border-red-200/70 dark:border-red-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-brand-red">
              <SlidersHorizontal size={15} />
              <span>Top 10 Hero Slideshow Configuration</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Enable this to feature this project in the scrolling TwinTales-style Hero Slideshow at the top of the Our Projects page.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                name="featuredInHero"
                checked={formData.featuredInHero}
                onChange={handleChange}
                className="w-5 h-5 rounded text-brand-red accent-brand-red"
              />
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                Show in Hero Slideshow
              </span>
            </label>

            {formData.featuredInHero && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Slide Position:
                </label>
                <select
                  name="heroOrder"
                  value={formData.heroOrder}
                  onChange={handleChange}
                  className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white text-xs font-extrabold"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((pos) => (
                    <option key={pos} value={pos}>
                      Slide #{pos}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Description Rich Text */}
        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1.5">
            Project Description &amp; Overview
          </label>
          <div className="bg-white rounded-xl overflow-hidden border border-gray-200 dark:border-slate-700">
            <RichTextEditor
              value={formData.description}
              onChange={(val) => setFormData({ ...formData, description: val })}
              placeholder="Write project description, how it works, and key highlights..."
              minHeight="180px"
            />
          </div>
        </div>

        {/* Status & Submit */}
        <div className="flex flex-wrap items-center justify-between gap-6 pt-4 border-t border-gray-200 dark:border-slate-800">
          <div className="flex items-center gap-6">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                Publication Status
              </label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className="px-4 py-2 border border-gray-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white rounded-xl text-sm font-bold"
              >
                <option value="PUBLISHED">Published (Visible on Our Projects)</option>
                <option value="DRAFT">Draft (Hidden)</option>
              </select>
            </div>

            <div className="pt-5">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  name="isFeatured"
                  checked={formData.isFeatured}
                  onChange={handleChange}
                  className="w-5 h-5 rounded text-brand-red accent-brand-red"
                />
                <span className="text-sm font-bold text-gray-700 dark:text-gray-300">
                  Mark as Featured Project
                </span>
              </label>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-8 py-3 bg-brand-red text-white font-bold text-sm rounded-xl hover:bg-red-700 transition-all shadow-lg shadow-brand-red/20 disabled:opacity-60 flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 size={16} className="animate-spin" />}
              {saving ? 'SAVING...' : isEditing ? 'UPDATE PROJECT' : 'PUBLISH PROJECT'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default AdminPortfolioForm;
