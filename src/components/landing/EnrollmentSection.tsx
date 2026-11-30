'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { Smartphone, Loader2, CheckCircle2, XCircle, ArrowRight } from 'lucide-react'
import toast from 'react-hot-toast'
import { COURSE_OPTIONS, getCourseOption } from '@/lib/course-options'
import type { CourseOption } from '@/lib/course-options'

type Step = 'form' | 'pending' | 'success' | 'failed'

interface EnrollmentSectionProps {
  courses: CourseOption[]
}

export default function EnrollmentSection({ courses }: EnrollmentSectionProps) {
  const searchParams = useSearchParams()
  const requestedCourseSlug = getCourseOption(searchParams.get('course'), courses).slug
  const [step, setStep] = useState<Step>('form')
  const [loading, setLoading] = useState(false)
  const [checkoutRequestId, setCheckoutRequestId] = useState('')
  const [receiptNo, setReceiptNo] = useState('')
  const [pollCount, setPollCount] = useState(0)
  const [selectedCourseSlug, setSelectedCourseSlug] = useState(requestedCourseSlug)
  const selectedCourseSlugRef = useRef(requestedCourseSlug)

  const [form, setForm] = useState({ name: '', email: '', phone: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})

  const selectedCourse = getCourseOption(selectedCourseSlug, courses)

  // Next.js can preserve this client component during navigation between course CTAs.
  // Keep the selected course in sync with the latest ?course= value in that case.
  useEffect(() => {
    if (requestedCourseSlug === selectedCourseSlugRef.current) return

    selectedCourseSlugRef.current = requestedCourseSlug
    setSelectedCourseSlug(requestedCourseSlug)
    setStep('form')
    setCheckoutRequestId('')
    setReceiptNo('')
    setPollCount(0)
  }, [requestedCourseSlug])

  const validate = () => {
    const e: Record<string, string> = {}
    if (!form.name.trim() || form.name.length < 2) e.name = 'Enter your full name'
    if (!form.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'Enter a valid email'
    if (!form.phone || !/^(07|01|2547|2541|\+2547|\+2541)\d{8}$/.test(form.phone.replace(/\s/g, '')))
      e.phone = 'Enter a valid Safaricom/Airtel number (07XXXXXXXX or 01XXXXXXXX)'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!validate()) return

    setLoading(true)
    try {
      const courseSlug = selectedCourseSlugRef.current
      const courseForPayment = getCourseOption(courseSlug, courses)

      const res = await fetch('/api/mpesa/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          email: form.email.toLowerCase().trim(),
          phone: form.phone.trim(),
          courseId: courseForPayment.slug,
          courseSlug: courseForPayment.slug,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        toast.error(data.error || 'Failed to initiate payment')
        return
      }

      setCheckoutRequestId(data.checkoutRequestId)
      setStep('pending')
      setPollCount(0)
    } catch {
      toast.error('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  // Poll for payment status every 3 seconds (max 40 attempts = 2 min)
  const pollStatus = useCallback(async () => {
    if (!checkoutRequestId || step !== 'pending') return

    try {
      const res = await fetch(`/api/mpesa/status?checkoutRequestId=${checkoutRequestId}`)
      const data = await res.json()

      if (data.status === 'completed') {
        setReceiptNo(data.receipt || data.transactionId || '')
        setStep('success')
      } else if (data.status === 'failed' || data.status === 'cancelled') {
        setStep('failed')
      } else {
        // Still pending
        setPollCount(c => c + 1)
        if (pollCount >= 40) {
          toast.error('Payment timeout. Please check your M-Pesa and try again.')
          setStep('failed')
        }
      }
    } catch {
      // Silently continue polling
    }
  }, [checkoutRequestId, step, pollCount])

  useEffect(() => {
    if (step !== 'pending') return
    const interval = setInterval(pollStatus, 3000)
    return () => clearInterval(interval)
  }, [step, pollStatus])

  const inputClass = (field: string) =>
    `w-full bg-white border rounded-xl px-4 py-3.5 text-dark-900 placeholder-dark-400 outline-none transition-all focus:ring-2 focus:ring-brand-500/20 ${
      errors[field] ? 'border-red-500' : 'border-brand-100 hover:border-brand-300 focus:border-brand-500'
    }`

  const selectCourse = (slug: string) => {
    selectedCourseSlugRef.current = slug
    setSelectedCourseSlug(slug)
    setStep('form')
    setCheckoutRequestId('')
    setReceiptNo('')
    setPollCount(0)
  }

  return (
    <section id="enroll" className="py-20 bg-brand-50/60 border-y border-brand-50">
      <div className="max-w-xl mx-auto px-4 sm:px-6">
        <div className="text-center mb-12">
          <p className="section-label mb-3">Get Started Today</p>
          <h2 className="text-4xl font-bold text-dark-900 mb-4">Enroll in 60 Seconds</h2>
          <p className="text-dark-600">Pay with M-Pesa — no card or account needed</p>
        </div>

        {step !== 'form' && <div aria-hidden="true" className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-sm" />}
        <div
          role={step === 'form' ? undefined : 'dialog'}
          aria-modal={step === 'form' ? undefined : true}
          aria-labelledby={step === 'form' ? undefined : 'payment-status-title'}
          className={`card enrollment-card ${step === 'form' ? '' : 'fixed left-1/2 top-1/2 z-[100] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 max-h-[calc(100dvh-2rem)] overflow-y-auto'}`}
        >
          {/* --- FORM STEP --- */}
          {step === 'form' && (
            <form onSubmit={handleSubmit} className="space-y-5">
              <fieldset className="course-choice">
                <div className="enrollment-step-heading">
                  <span className="enrollment-step-number">01</span>
                  <legend className="block text-sm font-semibold text-dark-900">Choose your course</legend>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {courses.map(course => {
                    const active = course.slug === selectedCourse.slug
                    return (
                      <button
                        key={course.slug}
                        type="button"
                        onClick={() => selectCourse(course.slug)}
                        aria-pressed={active}
                        className={`text-left rounded-xl border p-4 transition-all ${
                          active
                            ? 'border-brand-500 bg-brand-50 shadow-sm'
                            : 'border-brand-100 bg-white hover:border-brand-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 mb-2">
                          <div className="font-semibold text-dark-900 text-sm">{course.title}</div>
                          <div className="text-brand-700 font-bold text-sm">KES {course.priceKes.toLocaleString()}</div>
                        </div>
                        <p className="text-xs text-dark-500 leading-relaxed">{course.description}</p>
                        <div className="text-xs text-dark-500 mt-2">{course.duration}</div>
                      </button>
                    )
                  })}
                </div>
              </fieldset>

              <div>
                <label htmlFor="enroll-name" className="block text-sm font-medium text-dark-700 mb-2">Full name</label>
                <input
                  id="enroll-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  placeholder="e.g. Amina Wanjiku"
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  className={inputClass('name')}
                />
                {errors.name && <p className="text-red-400 text-xs mt-1">{errors.name}</p>}
              </div>

              <div>
                <label htmlFor="enroll-email" className="block text-sm font-medium text-dark-700 mb-2">Email address</label>
                <input
                  id="enroll-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@gmail.com"
                  value={form.email}
                  onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                  className={inputClass('email')}
                />
                {errors.email && <p className="text-red-400 text-xs mt-1">{errors.email}</p>}
              </div>

              <div>
                <label htmlFor="enroll-phone" className="block text-sm font-medium text-dark-700 mb-2">M-Pesa phone number</label>
                <div className="relative">
                  <Smartphone size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-dark-500" />
                  <input
                    id="enroll-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    required
                    placeholder="0712 345 678"
                    value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                    className={`${inputClass('phone')} pl-10`}
                  />
                </div>
                {errors.phone && <p className="text-red-400 text-xs mt-1">{errors.phone}</p>}
                <p className="text-dark-500 text-xs mt-1">We'll send an STK Push to this number</p>
              </div>

              {/* Summary */}
              <div className="enrollment-summary" aria-live="polite">
                <div>
                  <div className="text-sm text-dark-900 font-medium">{selectedCourse.title}</div>
                  <div className="text-xs text-dark-500">Lifetime access · {selectedCourse.duration}</div>
                </div>
                <div className="text-xl font-bold text-brand-700">KES {selectedCourse.priceKes.toLocaleString()}</div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full text-base disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <><Loader2 size={18} className="animate-spin" /> Initiating Payment...</>
                ) : (
                  <>Pay KES {selectedCourse.priceKes.toLocaleString()} via M-Pesa <ArrowRight size={18} /></>
                )}
              </button>

              <p className="text-xs text-dark-500 text-center">
                By enrolling you agree to our Terms of Service. Secure payment via Safaricom M-Pesa.
              </p>
            </form>
          )}

          {/* --- PENDING STEP --- */}
          {step === 'pending' && (
            <div className="text-center py-8">
              <div className="w-20 h-20 rounded-full bg-brand-50 border-2 border-brand-200 flex items-center justify-center mx-auto mb-6 animate-pulse-slow">
                <Smartphone size={32} className="text-brand-600" />
              </div>
              <h3 id="payment-status-title" className="text-xl font-bold text-dark-900 mb-2">Check Your Phone</h3>
              <p className="text-dark-600 mb-6">
                An M-Pesa prompt has been sent to{' '}
                <span className="text-dark-900 font-medium">{form.phone}</span>.
                Enter your M-Pesa PIN to complete payment.
              </p>
              <div className="bg-white rounded-xl p-4 mb-6 border border-brand-100">
                <div className="text-sm text-dark-600 mb-1">Waiting for payment confirmation...</div>
                <div className="flex items-center justify-center gap-2 text-brand-400">
                  <Loader2 size={16} className="animate-spin" />
                  <span className="text-sm font-medium">
                    Checking status ({pollCount * 3}s / 2min)
                  </span>
                </div>
              </div>
              <button
                onClick={() => setStep('form')}
                className="text-dark-500 hover:text-brand-700 text-sm transition-colors"
              >
                ← Cancel and go back
              </button>
            </div>
          )}

          {/* --- SUCCESS STEP --- */}
          {step === 'success' && (
            <div className="text-center py-8">
              <div className="w-20 h-20 rounded-full bg-brand-50 border-2 border-brand-200 flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 size={36} className="text-brand-600" />
              </div>
              <h3 id="payment-status-title" className="text-2xl font-bold text-dark-900 mb-2">Payment Confirmed! 🎉</h3>
              {receiptNo && (
                <div className="text-dark-500 text-sm mb-4">
                  Receipt: <span className="font-mono text-dark-900">{receiptNo}</span>
                </div>
              )}
              <p className="text-dark-600 mb-6">
                Welcome to <strong className="text-dark-900">{selectedCourse.title}!</strong> Check your email at{' '}
                <span className="text-brand-700">{form.email}</span> for your access details.
              </p>
              <a href="/dashboard" className="btn-primary w-full">
                Go to Your Dashboard →
              </a>
            </div>
          )}

          {/* --- FAILED STEP --- */}
          {step === 'failed' && (
            <div className="text-center py-8">
              <div className="w-20 h-20 rounded-full bg-red-500/10 border-2 border-red-500/30 flex items-center justify-center mx-auto mb-6">
                <XCircle size={36} className="text-red-400" />
              </div>
              <h3 id="payment-status-title" className="text-xl font-bold text-dark-900 mb-2">Payment Not Completed</h3>
              <p className="text-dark-600 mb-6">
                The payment was cancelled or timed out. Please try again. Make sure you have sufficient M-Pesa balance.
              </p>
              <button
                onClick={() => { setStep('form'); setErrors({}) }}
                className="btn-primary w-full"
              >
                Try Again
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
