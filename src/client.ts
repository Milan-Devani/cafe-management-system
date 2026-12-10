import { useEffect } from 'react'
import { configureStore, createSlice } from '@reduxjs/toolkit'
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import { useDispatch, useSelector } from 'react-redux'
import { io } from 'socket.io-client'

type Audience = 'staff' | 'customer' | 'public'
type Request = {
  path: string
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  audience?: Audience
}

export const apiBase = (import.meta.env.VITE_API_ORIGIN || '').replace(/\/$/, '') + '/api'
const readStored = (key: string) => sessionStorage.getItem(key) || ''

const identity = createSlice({
  name: 'identity',
  initialState: {
    staff: readStored('service-staff'),
    customer: readStored('service-customer'),
  },
  reducers: {
    setStaff(state, action: { payload: string }) { state.staff = action.payload },
    setCustomer(state, action: { payload: string }) { state.customer = action.payload },
  },
})

type IdentityState = { identity: ReturnType<typeof identity.reducer> }

const baseQuery = fetchBaseQuery({ baseUrl: apiBase })
const api = createApi({
  reducerPath: 'serviceApi',
  baseQuery: (request: Request, context, options) => {
    const audience = request.audience ?? 'staff'
    const token = audience === 'public' ? '' : (context.getState() as IdentityState).identity[audience]
    return baseQuery({
      url: request.path,
      method: request.method ?? 'GET',
      body: request.body,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }, context, options)
  },
  tagTypes: ['Live'],
  endpoints: (builder) => ({
    read: builder.query<unknown, Request>({
      query: (request) => request,
      providesTags: ['Live'],
    }),
    write: builder.mutation<unknown, Request>({
      query: (request) => ({ ...request, method: request.method || 'POST' }),
      invalidatesTags: (_result, error) => error ? [] : ['Live'],
    }),
  }),
})

export const store = configureStore({
  reducer: { identity: identity.reducer, [api.reducerPath]: api.reducer },
  middleware: (defaults) => defaults().concat(api.middleware),
})

export function useRead<T>(path: string | null, audience: Audience = 'staff') {
  const result = api.useReadQuery({ path: path ?? '', audience }, { skip: !path })
  return { ...result, data: result.currentData as T | undefined }
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null) {
    const data = 'data' in error ? error.data : error
    if (typeof data === 'object' && data !== null) {
      const detail = 'error' in data ? data.error : data
      if (typeof detail === 'string') return detail
      if (typeof detail === 'object' && detail !== null && 'message' in detail && typeof detail.message === 'string') return detail.message
    }
  }
  return 'Something went wrong. Please try again.'
}

export function useAction() {
  const [mutate, state] = api.useWriteMutation()
  async function write<T = unknown>(request: Request) {
    try {
      return await mutate(request).unwrap() as T
    } catch (error) {
      throw new Error(errorText(error), { cause: error })
    }
  }
  return [write, state] as const
}

export const useStaffToken = () => useSelector((state: IdentityState) => state.identity.staff)
export const useCustomerToken = () => useSelector((state: IdentityState) => state.identity.customer)

function useSaveToken(kind: 'staff' | 'customer') {
  const dispatch = useDispatch<typeof store.dispatch>()
  return (token: string) => {
    if (token) sessionStorage.setItem(`service-${kind}`, token)
    else sessionStorage.removeItem(`service-${kind}`)
    dispatch(kind === 'staff' ? identity.actions.setStaff(token) : identity.actions.setCustomer(token))
    dispatch(api.util.resetApiState())
  }
}

export const useSetStaffToken = () => useSaveToken('staff')
export const useSetCustomerToken = () => useSaveToken('customer')

export function useLive(audience: 'staff' | 'customer', qr?: string, cafe?: string) {
  const dispatch = useDispatch<typeof store.dispatch>()
  const staff = useStaffToken()
  const customer = useCustomerToken()
  const token = audience === 'staff' ? staff : customer
  useEffect(() => {
    if (!token && audience === 'staff') return
    const socket = io(import.meta.env.VITE_API_ORIGIN || undefined, { auth: { token, qr, cafe, audience } })
    const refresh = () => dispatch(api.util.invalidateTags(['Live']))
    socket.on('connect', refresh)
    socket.on('change', refresh)
    window.addEventListener('online', refresh)
    return () => {
      socket.disconnect()
      window.removeEventListener('online', refresh)
    }
  }, [token, qr, cafe, audience, dispatch])
}

export function money(amount: number | string | undefined, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: Number(amount ?? 0) % 100 ? 2 : 0 }).format(Number(amount ?? 0) / 100)
}
