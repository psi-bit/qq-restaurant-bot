/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./web/index.html', './web/src/**/*.{vue,js}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        background: 'rgb(var(--background) / <alpha-value>)',
        foreground: 'rgb(var(--foreground) / <alpha-value>)',
        card: { DEFAULT: 'rgb(var(--card) / <alpha-value>)', foreground: 'rgb(var(--card-foreground) / <alpha-value>)' },
        primary: { DEFAULT: 'rgb(var(--primary) / <alpha-value>)', foreground: 'rgb(var(--primary-foreground) / <alpha-value>)' },
        secondary: { DEFAULT: 'rgb(var(--secondary) / <alpha-value>)', foreground: 'rgb(var(--secondary-foreground) / <alpha-value>)' },
        accent: { DEFAULT: 'rgb(var(--accent) / <alpha-value>)', foreground: 'rgb(var(--accent-foreground) / <alpha-value>)' },
        muted: { DEFAULT: 'rgb(var(--muted) / <alpha-value>)', foreground: 'rgb(var(--muted-foreground) / <alpha-value>)' },
        success: 'rgb(var(--success) / <alpha-value>)',
        warning: 'rgb(var(--warning) / <alpha-value>)',
        destructive: 'rgb(var(--destructive) / <alpha-value>)',
        border: 'rgb(var(--border) / <alpha-value>)',
        input: 'rgb(var(--input) / <alpha-value>)',
        ring: 'rgb(var(--ring) / <alpha-value>)',
        butter: 'rgb(var(--butter) / <alpha-value>)',
        ink: 'rgb(var(--ink) / <alpha-value>)',
        role: {
          admin: 'rgb(var(--role-admin) / <alpha-value>)',
          svip: 'rgb(var(--role-svip) / <alpha-value>)',
          vip: 'rgb(var(--role-vip) / <alpha-value>)',
          user: 'rgb(var(--role-user) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Bahnschrift', '"Segoe UI Variable"', '"Microsoft YaHei UI"', '"Microsoft YaHei"', '"PingFang SC"', 'system-ui', 'sans-serif'],
        display: ['Bahnschrift', '"Segoe UI Variable"', '"Microsoft YaHei UI"', '"Microsoft YaHei"', '"PingFang SC"', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Code"', '"SFMono-Regular"', 'Consolas', '"Liberation Mono"', 'monospace'],
      },
      borderRadius: {
        xl: '1.25rem',
        lg: '1rem',
        md: '0.75rem',
        sm: '0.5rem',
      },
      boxShadow: {
        /* 旧类名保留，值换成参考站的柔和投影，避免 14 个视图逐个改 */
        hard: '0 1px 2px rgb(15 23 42 / 0.04), 0 10px 28px rgb(27 73 82 / 0.07)',
        'hard-lg': '0 4px 12px rgb(15 23 42 / 0.06), 0 24px 60px rgb(15 23 42 / 0.12)',
        soft: '0 1px 2px rgb(15 23 42 / 0.04), 0 10px 28px rgb(27 73 82 / 0.07)',
        lift: '0 8px 24px rgb(15 23 42 / 0.08)',
        pop: '0 18px 44px rgb(15 23 42 / 0.16)',
      },
      transitionTimingFunction: {
        'out-quart': 'cubic-bezier(0.165, 0.84, 0.44, 1)',
        'out-expo': 'cubic-bezier(0.19, 1, 0.22, 1)',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-6px)' },
        },
      },
      animation: {
        shimmer: 'shimmer 3s linear infinite',
        float: 'float 5s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
