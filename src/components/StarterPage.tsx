import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowRight,
  Building2,
  Cpu,
  Fingerprint,
  IdCard,
  Landmark,
  LogIn,
  Rocket,
  ShieldCheck,
  Smartphone,
  UserCheck,
  UserCog,
  UserPlus,
  Wifi,
  Zap,
} from 'lucide-react';

interface StarterPageProps {
  onNavigateAuth: (initialMode?: 'signup' | 'login', selectedService?: string) => void;
}

interface TiltCardProps {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}

function TiltCard({ children, className = '', onClick }: TiltCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [transformStyle, setTransformStyle] = useState(
    'perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)'
  );
  const [glareStyle, setGlareStyle] = useState({
    opacity: 0,
    background: 'radial-gradient(circle at 50% 50%, rgba(255,255,255,0.25), transparent 60%)',
  });

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const maxTilt = 12;
    const rotateX = ((y - centerY) / centerY) * -maxTilt;
    const rotateY = ((x - centerX) / centerX) * maxTilt;

    setTransformStyle(
      `perspective(1000px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(
        2
      )}deg) scale3d(1.02, 1.02, 1.02)`
    );

    const glareX = (x / rect.width) * 100;
    const glareY = (y / rect.height) * 100;
    setGlareStyle({
      opacity: 0.25,
      background: `radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255, 255, 255, 0.85), transparent 65%)`,
    });
  };

  const handleMouseLeave = () => {
    setTransformStyle('perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)');
    setGlareStyle((prev) => ({ ...prev, opacity: 0 }));
  };

  return (
    <div
      ref={cardRef}
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={{
        transform: transformStyle,
        transition: 'transform 300ms cubic-bezier(0.03, 0.98, 0.52, 0.99)',
      }}
      className={`glass-card rounded-2xl p-6 cursor-pointer relative overflow-hidden group ${className}`}
    >
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-300 z-20"
        style={{
          opacity: glareStyle.opacity,
          background: glareStyle.background,
        }}
      />
      <div className="glass-inner space-y-4 relative z-10">{children}</div>
    </div>
  );
}

export default function StarterPage({ onNavigateAuth }: StarterPageProps) {
  const canvasMountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 3D Wireframe Digital Globe Assembly (Composite Group)
    const globeGroup = new THREE.Group();
    globeGroup.position.set(8, 0, -15);

    const globeGeo = new THREE.IcosahedronGeometry(11, 2);
    const globeMat = new THREE.MeshBasicMaterial({
      color: 0x00f2fe,
      wireframe: true,
      transparent: true,
      opacity: 0.16,
    });
    const globe = new THREE.Mesh(globeGeo, globeMat);
    globeGroup.add(globe);

    const innerCoreGeo = new THREE.IcosahedronGeometry(6.5, 1);
    const innerCoreMat = new THREE.MeshBasicMaterial({
      color: 0x00e676,
      wireframe: true,
      transparent: true,
      opacity: 0.1,
    });
    const innerCore = new THREE.Mesh(innerCoreGeo, innerCoreMat);
    globeGroup.add(innerCore);

    const ringGeo = new THREE.TorusGeometry(13.5, 0.06, 12, 80);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x4facfe,
      transparent: true,
      opacity: 0.25,
    });
    const orbitalRing = new THREE.Mesh(ringGeo, ringMat);
    orbitalRing.rotation.x = Math.PI / 2.4;
    globeGroup.add(orbitalRing);

    scene.add(globeGroup);

    // Floating Data Particles
    const particlesGeo = new THREE.BufferGeometry();
    const count = 900;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) {
      positions[i] = (Math.random() - 0.5) * 60;
    }
    particlesGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const particlesMat = new THREE.PointsMaterial({
      size: 0.14,
      color: 0x00e676,
      transparent: true,
      opacity: 0.75,
    });
    const particles = new THREE.Points(particlesGeo, particlesMat);
    scene.add(particles);

    camera.position.z = 18;

    let mouseX = 0;
    let mouseY = 0;
    const handleMouseMove = (e: MouseEvent) => {
      mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('mousemove', handleMouseMove);

    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    let disposed = false;
    let previousFrameTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const currentFrameTime = performance.now();
      const dt = Math.min((currentFrameTime - previousFrameTime) / 1000, 0.1);
      previousFrameTime = currentFrameTime;
      globe.rotation.y += 0.18 * dt;
      globe.rotation.x += 0.09 * dt;
      innerCore.rotation.y -= 0.25 * dt;
      orbitalRing.rotation.z += 0.15 * dt;
      particles.rotation.y -= 0.05 * dt;

      camera.position.x += (mouseX * 2 - camera.position.x) * 0.05;
      camera.position.y += (-mouseY * 2 - camera.position.y) * 0.05;
      camera.lookAt(scene.position);

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('resize', handleResize);
      globeGeo.dispose();
      globeMat.dispose();
      innerCoreGeo.dispose();
      innerCoreMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      particlesGeo.dispose();
      particlesMat.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="min-h-screen relative text-white selection:bg-cyan-400 selection:text-black">
      {/* 3D Background Canvas Container */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 w-full h-full pointer-events-none"
        style={{ zIndex: 0 }}
      />

      {/* Main Content Wrapper */}
      <div className="relative z-10">
        {/* Navbar */}
        <nav className="sticky top-0 z-40 border-b border-white/10 bg-[#040714]/90 backdrop-blur-md">
          <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
            <a href="#top" className="flex items-center gap-3 whitespace-nowrap shrink-0">
              <img
                src="/assets/aistudio/1797197266707_d987b10b.jpg"
                alt="3X Hub"
                className="w-10 h-10 rounded-xl object-cover border border-cyan-400/40 shadow-lg shadow-cyan-500/30"
              />
              <span className="text-xl font-bold tracking-wider bg-clip-text text-transparent bg-gradient-to-r from-white via-cyan-200 to-violet-400">
                3X <span className="text-cyan-400">Hub</span>
              </span>
            </a>

            <div className="hidden md:flex items-center gap-8 text-sm text-gray-300">
              <a
                href="#services"
                className="hover:text-cyan-400 transition whitespace-nowrap shrink-0"
              >
                NIN &amp; BVN
              </a>
              <a
                href="#services"
                className="hover:text-cyan-400 transition whitespace-nowrap shrink-0"
              >
                Modification
              </a>
              <a
                href="#services"
                className="hover:text-cyan-400 transition whitespace-nowrap shrink-0"
              >
                VTU Data &amp; Airtime
              </a>
              <a
                href="#services"
                className="hover:text-cyan-400 transition whitespace-nowrap shrink-0"
              >
                CAC &amp; Filing
              </a>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateAuth('login')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/15 text-white text-sm font-medium hover:bg-white/10 transition cursor-pointer whitespace-nowrap"
              >
                <LogIn className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>Login</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('signup')}
                className="glow-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-black font-bold text-sm cursor-pointer whitespace-nowrap"
              >
                <Rocket className="w-4 h-4 shrink-0" />
                <span>Get Started</span>
              </button>
            </div>
          </div>
        </nav>

        {/* Hero Section */}
        <section
          id="top"
          className="max-w-7xl mx-auto px-6 pt-14 pb-20 grid lg:grid-cols-2 gap-12 items-center"
        >
          <div className="space-y-6">
            <div className="inline-flex items-center gap-2 text-emerald-300 text-xs font-semibold tracking-wide">
              <Zap className="w-4 h-4 text-cyan-400" />
              <span>IDENTITY · BVN · CAC · VTU DIGITAL PORTAL</span>
            </div>

            <h1 className="text-4xl md:text-6xl font-bold leading-tight">
              <span className="block text-white">Next-Gen AI,</span>
              <span className="block bg-clip-text text-transparent bg-gradient-to-r from-cyan-400 via-emerald-400 to-teal-300">
                BVN, NIN &amp; VTU
              </span>
              <span className="block bg-clip-text text-transparent bg-gradient-to-r from-lime-200 via-emerald-100 to-white">
                Digital Solutions
              </span>
            </h1>

            <p className="text-gray-300 text-lg leading-relaxed">
              Process NIN &amp; BVN agency requests, biodata modifications, BVN enrollment
              onboarding, CAC registrations, and instant Data &amp; Airtime top-ups (MTN, Airtel,
              Glo, 9mobile) all from one Paystack-powered wallet.
            </p>

            <div className="flex flex-wrap gap-4 pt-2">
              <button
                type="button"
                onClick={() => onNavigateAuth('signup')}
                className="glow-btn inline-flex items-center gap-2 px-8 py-4 rounded-xl text-black font-bold text-base cursor-pointer"
              >
                <Rocket className="w-4 h-4 shrink-0" />
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('login')}
                className="inline-flex items-center gap-2 px-8 py-4 rounded-xl glass-card hover:border-cyan-400 text-white font-semibold text-base transition cursor-pointer"
              >
                <LogIn className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>Login</span>
              </button>
            </div>

            {/* Clean Icon Trust Strip */}
            <div className="pt-6 flex flex-wrap items-center gap-4 text-xs text-gray-300">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-400">
                  <IdCard className="w-4 h-4" />
                </div>
                <span className="text-emerald-300 font-semibold">NIN Services</span>
              </div>

              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-400">
                  <Landmark className="w-4 h-4" />
                </div>
                <span className="text-cyan-300 font-semibold">BVN Agency</span>
              </div>

              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-green-500/15 border border-green-400/30 flex items-center justify-center text-green-400">
                  <Building2 className="w-4 h-4" />
                </div>
                <span className="text-green-300 font-semibold">CAC Accredited</span>
              </div>

              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400">
                  <Wifi className="w-4 h-4" />
                </div>
                <span className="text-amber-300 font-semibold">All Networks VTU</span>
              </div>
            </div>
          </div>

          {/* 3D Floating Interactive Icon Card Stack */}
          <div className="relative flex justify-center items-center">
            <div className="floating-3d w-full max-w-md glass-card rounded-3xl p-6 border border-cyan-400/30 relative">
              {/* Sleek Icon Showcase Header */}
              <div className="relative rounded-2xl overflow-hidden mb-5 border border-cyan-400/20 bg-gradient-to-br from-[#0e2249] via-[#0b1936] to-[#081226] p-5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] text-cyan-300 uppercase tracking-widest font-semibold">
                    Digital Agency Hub
                  </p>
                  <h3 className="text-lg font-bold text-white mt-0.5">
                    Instant Identity &amp; VTU
                  </h3>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-cyan-500/20 border border-cyan-400/35 flex items-center justify-center text-cyan-300 shrink-0">
                  <Cpu className="w-6 h-6" />
                </div>
              </div>

              {/* Interactive Service Shortcut Cards (Pure Crisp Icons) */}
              <div className="space-y-3.5">
                <button
                  type="button"
                  onClick={() => onNavigateAuth('signup', 'NIN Verification & Plastic Slip')}
                  className="w-full text-left p-3.5 rounded-2xl bg-gradient-to-r from-emerald-900/40 to-teal-900/30 border border-emerald-500/30 hover:border-emerald-400 flex items-center justify-between gap-3 transition cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0">
                      <IdCard className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-xs text-emerald-300">NIN &amp; Slip Printing</p>
                      <p className="font-bold text-sm text-white">Digital &amp; Plastic ID Print</p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-emerald-400 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => onNavigateAuth('signup', 'BVN Verification & Phone Lookup')}
                  className="w-full text-left p-3.5 rounded-2xl bg-gradient-to-r from-blue-900/40 to-indigo-900/30 border border-cyan-500/30 hover:border-cyan-400 flex items-center justify-between gap-3 transition cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-cyan-500/20 border border-cyan-400/35 flex items-center justify-center text-cyan-300 shrink-0">
                      <Landmark className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-xs text-cyan-300">BVN Portal</p>
                      <p className="font-bold text-sm text-white">
                        BVN Lookup, Retrieve &amp; Mod
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-cyan-400 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => onNavigateAuth('signup', 'Automated VTU Data & Airtime')}
                  className="w-full text-left p-3.5 rounded-2xl bg-gradient-to-r from-amber-900/35 via-orange-900/25 to-emerald-900/30 border border-amber-500/30 hover:border-amber-400 flex items-center justify-between gap-3 transition cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-amber-500/20 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
                      <Wifi className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-xs text-amber-300">Automated VTU</p>
                      <p className="font-bold text-sm text-white">
                        MTN · Airtel · Glo · 9mobile
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-amber-300 shrink-0" />
                </button>
              </div>

              <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-between text-xs text-gray-300">
                <span>Ready to access your portal?</span>
                <button
                  type="button"
                  onClick={() => onNavigateAuth('login')}
                  className="inline-flex items-center gap-1.5 text-cyan-400 hover:text-cyan-300 font-bold cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>Login</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Icon-Only Quick Modules Strip */}
        <section className="max-w-7xl mx-auto px-6 pb-8">
          <div className="glass-card rounded-2xl p-4 border border-white/10 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4 items-center">
            <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
                <Fingerprint className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-emerald-300">NIN Desk</p>
                <p className="text-[10px] text-gray-400">Slip &amp; Search</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                <Landmark className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-cyan-300">BVN Desk</p>
                <p className="text-[10px] text-gray-400">Retrieve &amp; Mod</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5">
              <div className="w-10 h-10 rounded-xl bg-green-500/15 border border-green-400/30 flex items-center justify-center text-green-300 shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-green-300">CAC Nigeria</p>
                <p className="text-[10px] text-gray-400">Business Registry</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
                <Wifi className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-amber-300">Instant VTU</p>
                <p className="text-[10px] text-gray-400">Airtime &amp; Data</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5">
              <div className="w-10 h-10 rounded-xl bg-purple-500/15 border border-purple-400/30 flex items-center justify-center text-purple-300 shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-purple-300">SIM Services</p>
                <p className="text-[10px] text-gray-400">NIN-SIM Linkage</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white/5">
              <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-400/30 flex items-center justify-center text-blue-300 shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-blue-300">Paystack</p>
                <p className="text-[10px] text-gray-400">Instant Funding</p>
              </div>
            </div>
          </div>
        </section>

        {/* 3D Tilt Services Grid (Pure Clean Icon Cards) */}
        <section id="services" className="max-w-7xl mx-auto px-6 py-16">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">Our Core Digital Services</h2>
            <p className="text-gray-400">
              Hover or tap any card to explore our automated service modules. Click any module to
              sign in and launch immediately.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
            {/* Card 1: NIN Verification & Print */}
            <TiltCard onClick={() => onNavigateAuth('signup', 'NIN Verification & Print')}>
              <div className="flex items-center justify-between">
                <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-300">
                  <IdCard className="w-7 h-7" />
                </div>
                <span className="text-xs font-semibold text-emerald-400">NIN Desk</span>
              </div>
              <div>
                <h3 className="text-xl font-bold text-emerald-300">
                  NIN Verification &amp; Print
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  NIN, Phone &amp; Demographic Lookup Requests
                </p>
              </div>
              <p className="text-gray-300 text-sm leading-relaxed">
                Submit NIN lookups using NIN number, Phone Number, or Demographic details and
                prepare crisp digital &amp; plastic slips.
              </p>
              <div className="pt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                <span>Launch NIN Module</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </TiltCard>

            {/* Card 2: BVN Services & Phone Search */}
            <TiltCard onClick={() => onNavigateAuth('signup', 'BVN Verify & Phone Lookup')}>
              <div className="flex items-center justify-between">
                <div className="w-14 h-14 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center text-cyan-300">
                  <Landmark className="w-7 h-7" />
                </div>
                <span className="text-xs font-semibold text-cyan-400">BVN Portal</span>
              </div>
              <div>
                <h3 className="text-xl font-bold text-cyan-300">
                  BVN Services &amp; Phone Lookup
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  BVN Check, Retrieve &amp; Deletion Processing
                </p>
              </div>
              <p className="text-gray-300 text-sm leading-relaxed">
                Fast agency BVN retrieval, verification requests, phone search, and duplicate BVN
                record cleanup with wallet tracking.
              </p>
              <div className="pt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400">
                <span>Open BVN Module</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </TiltCard>

            {/* Card 3: NIN & BVN Modification */}
            <TiltCard onClick={() => onNavigateAuth('signup', 'NIN & BVN Modification')}>
              <div className="flex items-center justify-between">
                <div className="w-14 h-14 rounded-2xl bg-purple-500/15 border border-purple-400/35 flex items-center justify-center text-purple-300">
                  <UserCog className="w-7 h-7" />
                </div>
                <span className="text-xs font-semibold text-purple-400">Fast Queue</span>
              </div>
              <div>
                <h3 className="text-xl font-bold text-purple-300">
                  NIN &amp; BVN Modification
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Biodata Correction &amp; Self-Service Unblock
                </p>
              </div>
              <p className="text-gray-300 text-sm leading-relaxed">
                Fast correction of Name, Date of Birth, Phone Number, or Address on both NIN and
                BVN profiles with real-time queue status.
              </p>
              <div className="pt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-purple-400">
                <span>Fast Agency Queue</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </TiltCard>

            {/* Card 4: Enrollment & Personalization */}
            <TiltCard onClick={() => onNavigateAuth('signup', 'NIN Enrollment & Personalization')}>
              <div className="flex items-center justify-between">
                <div className="w-14 h-14 rounded-2xl bg-blue-500/15 border border-blue-400/35 flex items-center justify-center text-blue-300">
                  <UserCheck className="w-7 h-7" />
                </div>
                <span className="text-xs font-semibold text-blue-400">Enrollment</span>
              </div>
              <div>
                <h3 className="text-xl font-bold text-blue-300">
                  NIN Enrollment &amp; Personalization
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Personalization, Attestation &amp; Tracking ID
                </p>
              </div>
              <p className="text-gray-300 text-sm leading-relaxed">
                Process fresh NIN enrollment, record personalization, slip activation, and birth
                attestation requests seamlessly.
              </p>
              <div className="pt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-400">
                <span>Start Enrollment</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </TiltCard>

            {/* Card 5: Cheap Data & Airtime VTU */}
            <TiltCard onClick={() => onNavigateAuth('signup', 'Data & Airtime (All Networks)')}>
              <div className="flex items-center justify-between">
                <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300">
                  <Wifi className="w-7 h-7" />
                </div>
                <span className="text-xs font-semibold text-amber-400">Automated VTU</span>
              </div>
              <div>
                <h3 className="text-xl font-bold text-amber-300">
                  Data &amp; Airtime (All Networks)
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  MTN · Airtel · Glo · 9mobile Instant Top-Up
                </p>
              </div>
              <p className="text-gray-300 text-sm leading-relaxed">
                SME, Corporate Gifting &amp; Direct Data bundles plus discounted Airtime top-up for
                MTN, Airtel, Glo, and 9mobile.
              </p>
              <div className="pt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                <span>Vend Data &amp; Airtime</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </TiltCard>

            {/* Card 6: CAC Registration */}
            <TiltCard onClick={() => onNavigateAuth('signup', 'CAC Business Registration')}>
              <div className="flex items-center justify-between">
                <div className="w-14 h-14 rounded-2xl bg-green-500/15 border border-green-400/35 flex items-center justify-center text-green-300">
                  <Building2 className="w-7 h-7" />
                </div>
                <span className="text-xs font-semibold text-green-400">CAC Filing</span>
              </div>
              <div>
                <h3 className="text-xl font-bold text-green-300">CAC, SCUML &amp; TIN Filing</h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Business Name, Annual Returns &amp; Newspaper Pub
                </p>
              </div>
              <p className="text-gray-300 text-sm leading-relaxed">
                Register your Business Name, LTD company, CAC Annual Returns, SCUML certificate,
                TIN Number, and Newspaper publications.
              </p>
              <div className="pt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-green-400">
                <span>Start CAC Filing</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </TiltCard>
          </div>

          {/* Bottom Callout to Login & Sign Up */}
          <div className="mt-16 glass-card rounded-3xl p-8 md:p-10 border border-cyan-400/30 flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-2 text-center md:text-left">
              <span className="text-xs font-bold uppercase tracking-widest text-cyan-400">
                Instant Digital Access
              </span>
              <h3 className="text-2xl md:text-3xl font-bold">
                Ready to start verifying identities &amp; vending VTU?
              </h3>
              <p className="text-gray-300 text-sm max-w-xl">
                Sign in or register on 3X Hub to access NIN, BVN, CAC, and automated VTU
                services from one wallet.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateAuth('login')}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl border border-cyan-400/50 text-cyan-300 font-semibold text-sm hover:bg-cyan-400/10 transition cursor-pointer"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>Login</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('signup')}
                className="glow-btn inline-flex items-center gap-2 px-7 py-3.5 rounded-xl text-black font-bold text-sm cursor-pointer"
              >
                <Rocket className="w-4 h-4 shrink-0" />
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="border-t border-white/10 bg-[#040714]/90 py-8 px-6 text-center text-xs text-gray-400">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2.5 gap-y-1">
              <span>© {new Date().getFullYear()} 3XHUB. All rights reserved.</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-slate-300">RC9322100</span>
              <span aria-hidden="true">·</span>
              <a
                href="mailto:abba3timescyberguru@gmail.com"
                className="text-cyan-300 hover:text-cyan-200 transition"
              >
                abba3timescyberguru@gmail.com
              </a>
              <span aria-hidden="true">·</span>
              <a
                href="https://wa.me/2347053929006"
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-300 hover:text-emerald-200 font-mono transition"
              >
                07053929006
              </a>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-6">
              <button
                type="button"
                onClick={() => onNavigateAuth('login')}
                className="inline-flex items-center gap-1.5 hover:text-cyan-400 transition cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span>Login</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('signup')}
                className="inline-flex items-center gap-1.5 hover:text-cyan-400 transition cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0" />
                <span>Get Started</span>
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
