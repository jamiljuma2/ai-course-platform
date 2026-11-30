'use client'

import { createContext, useCallback, useContext, useMemo, useState } from 'react'

interface EnrollmentFlowContextValue {
  selectedCourseSlug: string
  isOpen: boolean
  openEnrollment: (courseSlug: string) => void
  closeEnrollment: () => void
}

const EnrollmentFlowContext = createContext<EnrollmentFlowContextValue | null>(null)

export function EnrollmentFlowProvider({
  defaultCourseSlug,
  children,
}: {
  defaultCourseSlug: string
  children: React.ReactNode
}) {
  const [selectedCourseSlug, setSelectedCourseSlug] = useState(defaultCourseSlug)
  const [isOpen, setIsOpen] = useState(false)

  const openEnrollment = useCallback((courseSlug: string) => {
    setSelectedCourseSlug(courseSlug)
    setIsOpen(true)
  }, [])

  const closeEnrollment = useCallback(() => setIsOpen(false), [])

  const value = useMemo(
    () => ({ selectedCourseSlug, isOpen, openEnrollment, closeEnrollment }),
    [selectedCourseSlug, isOpen, openEnrollment, closeEnrollment]
  )

  return <EnrollmentFlowContext.Provider value={value}>{children}</EnrollmentFlowContext.Provider>
}

export function useEnrollmentFlow() {
  const context = useContext(EnrollmentFlowContext)
  if (!context) throw new Error('Enrollment components must be inside EnrollmentFlowProvider')
  return context
}
