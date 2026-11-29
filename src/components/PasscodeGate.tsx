import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  CheckSquare,
  Clock,
  FileText,
  Info,
  Mail,
  Square,
  UserCheck
} from 'lucide-react';
import { verifySiteCoverCode } from '../services/adminService';

export const PASSCODE_STORAGE_KEY = 'opgames44_cover_unlocked_v3';

interface PasscodeGateProps {
  onUnlock: () => void;
}

interface InterviewPrompt {
  id: string;
  category: string;
  roleTitle: string;
  question: string;
  guidance: string;
  starterDraft: string;
}

const INTERVIEW_PROMPTS: InterviewPrompt[] = [
  {
    id: 'leadership',
    category: 'Behavioral Prompt 01',
    roleTitle: 'Associate Product & Operations',
    question:
      'Describe a time you stepped into an ambiguous problem with competing deadlines. How did you align stakeholders and measure the outcome?',
    guidance:
      'Aim for 250-400 words using Situation, Task, Action, and Result. Focus on decisions you personally owned.',
    starterDraft:
      'During our fall semester systems rollout, two partner teams relied on conflicting timeline spreadsheets that caused repeated handoff delays. With three days remaining before final review, I consolidated the milestone tracker into a single shared checklist and ran a 15-minute daily triage to resolve blockers early.\n\nInstead of rewriting the workflow from scratch, I prioritized the four highest-risk deliverables first and assigned clear owners for each sign-off. As a result, every team hit Friday’s deadline cleanly and review turnaround dropped by 35%.'
  },
  {
    id: 'adaptability',
    category: 'Behavioral Prompt 02',
    roleTitle: 'Software & Systems Intern',
    question:
      'Tell us about a technical setback or critical piece of feedback that changed how you approached a project.',
    guidance:
      'Highlight what you observed, how you adjusted your process, and what you applied to future work.',
    starterDraft:
      'Halfway through building an internal scheduling tool, early user testing revealed that teammates spent too much time navigating nested menus to update availability. Rather than defending the original layout, I shadowed three reviewers and mapped every extra click.\n\nBy collapsing status toggles onto the main summary view, average task completion dropped from forty seconds to under nine seconds.'
  },
  {
    id: 'goals',
    category: 'Role Motivation Essay',
    roleTitle: 'General Candidate Assessment',
    question:
      'Why does this role fit your long-term trajectory, and what perspective do you hope to bring in your first ninety days?',
    guidance:
      'Connect concrete past experiences to the specific responsibilities of the team you are interviewing with.',
    starterDraft:
      'I am drawn to environments where careful execution and clear communication turn messy processes into dependable tools. Over the past year, my favorite projects have sat right at the intersection of user research and practical implementation—listening closely to edge cases and shipping calm, reliable improvements.'
  }
];

const RUBRIC_ITEMS = [
  { id: 'star', label: 'Clear Situation & Ownership' },
  { id: 'action', label: 'Specific Personal Actions' },
  { id: 'metric', label: 'Quantifiable or Concrete Outcome' },
  { id: 'tone', label: 'Concise Professional Framing' }
];

export const PasscodeGate: React.FC<PasscodeGateProps> = ({ onUnlock }) => {
  const [selectedPromptId, setSelectedPromptId] = useState<string>(INTERVIEW_PROMPTS[0].id);
  const [draftByPrompt, setDraftByPrompt] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const p of INTERVIEW_PROMPTS) {
      initial[p.id] = p.starterDraft;
    }
    return initial;
  });
  const [checkedRubric, setCheckedRubric] = useState<Record<string, boolean>>({
    star: true,
    action: true,
    metric: false,
    tone: false
  });

  const [showDetails, setShowDetails] = useState(false);
  const [candidateName, setCandidateName] = useState('Jordan Taylor');
  const [targetRole, setTargetRole] = useState('Associate Operations Analyst');
  const [gmailInput, setGmailInput] = useState('');
  const [rememberOnDevice, setRememberOnDevice] = useState(false);
  const [detailsNotice, setDetailsNotice] = useState<string | null>(null);
  const [draftSavedNotice, setDraftSavedNotice] = useState(false);

  // Set realistic document title while the cover page is displayed
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Written Assessment — Candidate Response Portal';
    return () => {
      if (document.title === 'Written Assessment — Candidate Response Portal') {
        document.title = prevTitle || 'opgames44';
      }
    };
  }, []);

  const activePrompt =
    INTERVIEW_PROMPTS.find((p) => p.id === selectedPromptId) || INTERVIEW_PROMPTS[0];
  const currentDraft = draftByPrompt[activePrompt.id] || '';

  const wordCount = useMemo(() => {
    const trimmed = currentDraft.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [currentDraft]);

  const charCount = currentDraft.length;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 180));

  const completeUnlock = () => {
    try {
      localStorage.removeItem('owen_site_explicitly_locked');
      sessionStorage.setItem(PASSCODE_STORAGE_KEY, 'unlocked');
      if (rememberOnDevice) {
        localStorage.setItem(PASSCODE_STORAGE_KEY, 'unlocked');
      } else {
        localStorage.removeItem(PASSCODE_STORAGE_KEY);
      }
    } catch {}
    onUnlock();
  };

  const handleGmailChange = (value: string) => {
    setGmailInput(value);
    if (detailsNotice) setDetailsNotice(null);
    void verifySiteCoverCode(value).then((matched) => {
      if (matched) {
        completeUnlock();
      }
    });
  };

  const handleDetailsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const matched = await verifySiteCoverCode(gmailInput);
    if (matched) {
      completeUnlock();
      return;
    }
    setDetailsNotice('Candidate contact details updated for this session.');
  };

  const toggleRubricItem = (id: string) => {
    setCheckedRubric((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="min-h-screen w-full bg-[#F8FAFC] text-[#0F172A] font-sans select-text flex flex-col">
      {/* Top Academic / Recruiting Header */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#1E3A8A] text-white flex items-center justify-center shrink-0">
              <Briefcase className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Candidate Written Assessment
              </h1>
              <p className="text-xs text-slate-500 truncate">
                Structured Interview Essay &amp; Response Review
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 text-xs font-mono text-slate-500 bg-slate-100 px-2.5 py-1.5 rounded-md border border-slate-200">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>{wordCount} words</span>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowDetails((prev) => !prev);
                setDetailsNotice(null);
              }}
              aria-expanded={showDetails}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                showDetails
                  ? 'bg-[#1E3A8A] text-white border-[#1E3A8A]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Info className="w-4 h-4" />
              <span>Details</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex flex-col gap-6">
        {/* Details Panel (Revealed when pressing Details button) */}
        {showDetails && (
          <section
            aria-label="Candidate Interview Details"
            className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 sm:p-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Applicant &amp; Interview Details
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Confirm your applicant record and contact email before submitting your essay draft.
                </p>
              </div>
              <span className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded">
                Packet ID: INT-2026-044
              </span>
            </div>

            <form onSubmit={handleDetailsSubmit} className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="candidate-name" className="text-xs font-semibold text-slate-700">
                  Candidate Name
                </label>
                <input
                  id="candidate-name"
                  type="text"
                  value={candidateName}
                  onChange={(e) => setCandidateName(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#1E3A8A]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="candidate-role" className="text-xs font-semibold text-slate-700">
                  Target Role
                </label>
                <input
                  id="candidate-role"
                  type="text"
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#1E3A8A]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="candidate-gmail"
                  className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  <span>Gmail</span>
                </label>
                <input
                  id="candidate-gmail"
                  type="text"
                  value={gmailInput}
                  onChange={(e) => handleGmailChange(e.target.value)}
                  placeholder="Enter your Gmail..."
                  autoFocus
                  autoComplete="off"
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#1E3A8A]"
                />
              </div>

              <div className="md:col-span-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberOnDevice}
                    onChange={(e) => setRememberOnDevice(e.target.checked)}
                    className="rounded border-slate-300 accent-[#1E3A8A] cursor-pointer"
                  />
                  <span>Keep details verified on this browser</span>
                </label>

                <div className="flex items-center gap-3">
                  {detailsNotice && (
                    <span className="text-xs font-medium text-emerald-700">{detailsNotice}</span>
                  )}
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#1E3A8A] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Save Details
                  </button>
                </div>
              </div>
            </form>
          </section>
        )}

        {/* Prompt Switcher Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {INTERVIEW_PROMPTS.map((prompt) => {
            const isSelected = prompt.id === activePrompt.id;
            return (
              <button
                key={prompt.id}
                type="button"
                onClick={() => setSelectedPromptId(prompt.id)}
                className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-white border-[#1E3A8A] ring-1 ring-[#1E3A8A] shadow-sm'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span
                    className={`text-[11px] font-mono font-semibold uppercase tracking-wide ${
                      isSelected ? 'text-[#1E3A8A]' : 'text-slate-500'
                    }`}
                  >
                    {prompt.category}
                  </span>
                  <FileText
                    className={`w-3.5 h-3.5 ${isSelected ? 'text-[#1E3A8A]' : 'text-slate-400'}`}
                  />
                </div>
                <p className="text-xs font-bold text-slate-900">{prompt.roleTitle}</p>
              </button>
            );
          })}
        </div>

        {/* Essay Workspace & Rubric Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Essay Composer */}
          <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-slate-100 bg-slate-50/70">
              <div className="flex items-center justify-between gap-3 mb-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#1E3A8A] font-semibold">
                  {activePrompt.category} · {activePrompt.roleTitle}
                </span>
                <span className="text-xs font-mono text-slate-500">
                  ~{readingMinutes} min read
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
                {activePrompt.question}
              </h2>
              <p className="text-xs text-slate-600 mt-2">{activePrompt.guidance}</p>
            </div>

            <div className="p-5 sm:p-6">
              <label htmlFor="essay-response" className="sr-only">
                Essay Response Draft
              </label>
              <textarea
                id="essay-response"
                value={currentDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftByPrompt((prev) => ({ ...prev, [activePrompt.id]: val }));
                  if (draftSavedNotice) setDraftSavedNotice(false);
                }}
                rows={12}
                placeholder="Write your structured interview response here..."
                className="w-full resize-y rounded-lg border border-slate-200 bg-white p-4 text-[15px] leading-relaxed text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#1E3A8A]"
                style={{ fontFamily: 'Georgia, Cambria, "Times New Roman", Times, serif' }}
              />

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <div className="flex items-center gap-4 text-xs font-mono text-slate-500">
                  <span>{wordCount} words</span>
                  <span>{charCount} characters</span>
                </div>
                <div className="flex items-center gap-3">
                  {draftSavedNotice && (
                    <span className="text-xs font-medium text-emerald-700">
                      Draft saved locally
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setDraftSavedNotice(true)}
                    className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Save Draft
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Interview Review Rubric */}
          <aside className="lg:col-span-4 flex flex-col gap-4">
            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
              <div className="flex items-center gap-2 mb-3">
                <UserCheck className="w-4 h-4 text-[#1E3A8A]" />
                <h3 className="text-sm font-bold text-slate-900">Self-Review Checklist</h3>
              </div>
              <p className="text-xs text-slate-500 mb-4 leading-relaxed">
                Verify your response hits each evaluation standard prior to interview submission.
              </p>
              <div className="flex flex-col gap-2.5">
                {RUBRIC_ITEMS.map((item) => {
                  const checked = Boolean(checkedRubric[item.id]);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleRubricItem(item.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                        checked
                          ? 'bg-blue-50/70 border-blue-200 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-[#1E3A8A] shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Submission Summary
              </h3>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500">Candidate</dt>
                  <dd className="font-semibold text-slate-800">{candidateName || 'Unlisted'}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500">Role</dt>
                  <dd className="font-semibold text-slate-800 truncate max-w-[180px]">{targetRole || 'General'}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500">Contact Gmail</dt>
                  <dd className="font-mono text-slate-700">
                    {gmailInput.trim() ? 'Provided' : 'Not entered'}
                  </dd>
                </div>
              </dl>
              {!showDetails && (
                <button
                  type="button"
                  onClick={() => setShowDetails(true)}
                  className="mt-4 w-full py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  Open Details
                </button>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
};
