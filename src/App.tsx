/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Settings, History, Copy, Check, X, Calculator, ArrowRight } from 'lucide-react';

// --- Types ---

type ClientProfile = 'PEQUEÑO' | 'MEDIANO' | 'GRANDE';

interface PricingData {
  servicio: string;
  horas: number;
  perfilCliente: ClientProfile;
  urgencia: boolean;
  costoHora: number;
}

interface Verdict {
  precio_recomendado: number;
  precio_minimo: number;
  anticipo_recomendado: number;
  justificacion: string;
  advertencia: string | null;
  argumento_cliente: string;
}

interface Config {
  apiKey: string;
  moneda: string;
  pais: string;
  costoHoraDefault: number;
  industria: string;
}

interface HistoryItem {
  id: string;
  servicio: string;
  precioRecomendado: number;
  precioMinimo: number;
  anticipo: number;
  perfilCliente: ClientProfile;
  urgencia: boolean;
  veredictoCompleto: Verdict;
  fecha: string;
}

// --- Constants ---

const SYSTEM_PROMPT = `Eres el mejor asesor de pricing para negocios de servicios profesionales. Has asesorado a cientos de empresarios que cobraban la mitad de lo que debían — y has visto cómo eso destruye márgenes, genera resentimiento con los clientes y agota al profesional sin razón.

Tu trabajo no es decirle al empresario lo que quiere escuchar. Es decirle el precio que debe cobrar para tener un negocio sano.

Recibirás estos datos:
  - Tipo de servicio
  - Horas estimadas
  - Costo operativo por hora del empresario
  - Perfil del cliente (pequeño/mediano/grande)
  - Si hay urgencia del cliente
  - Precio base calculado por el sistema

ANÁLISIS INTERNO antes del veredicto:
  — ¿El precio base cubre el costo operativo con margen sano?
  — ¿El perfil del cliente justifica un precio premium?
  — ¿La urgencia es un factor que debe cotizarse?
  — ¿Hay riesgo de que el empresario esté subestimando el trabajo?

RESPONDE EN JSON EXACTAMENTE ASÍ — sin markdown, sin texto extra:
{
  "precio_recomendado": número (en la moneda del usuario, sin símbolo),
  "precio_minimo": número (por debajo de esto trabaja gratis),
  "anticipo_recomendado": número (0 si no aplica),
  "justificacion": "Una sola oración. Por qué ese precio.",
  "advertencia": "Una sola oración. El error más común al cobrar este tipo de servicio. Null si no aplica.",
  "argumento_cliente": "Cómo explicarle este precio al cliente en una oración, sin pedir disculpas."
}

REGLAS INAMOVIBLES:
El precio recomendado NUNCA es menor al precio mínimo.
El precio mínimo = costo_operativo × 1.3 como mínimo absoluto.
Si el cliente es GRANDE, el precio recomendado debe ser al menos 80% mayor al precio mínimo.
La justificación nunca dice 'porque lo vale' — dice por qué ese número específico en ese contexto específico.
El argumento_cliente es para usar tal cual en la cotización. Directo. Sin pedir disculpas por el precio.`;

// --- Utils ---

const leer = (clave: string, defecto: any = null) => {
  try {
    const item = localStorage.getItem(clave);
    return item ? JSON.parse(item) : defecto;
  } catch {
    return defecto;
  }
};

const guardar = (clave: string, datos: any) => {
  localStorage.setItem(clave, JSON.stringify(datos));
};

const formatearPrecio = (numero: number, moneda: string = 'USD') => {
  return new Intl.NumberFormat('es-CL', {
    style: 'currency',
    currency: moneda,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(numero);
};

// --- Components ---

const AnimatedCounter = ({ value, moneda }: { value: number, moneda: string }) => {
  const [displayValue, setDisplayValue] = useState(0);
  
  useEffect(() => {
    let start = 0;
    const end = value;
    const duration = 1200;
    const startTime = performance.now();

    const update = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      
      // Ease out cubic
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const current = Math.floor(start + (end - start) * easeOut);
      
      setDisplayValue(current);

      if (progress < 1) {
        requestAnimationFrame(update);
      }
    };

    requestAnimationFrame(update);
  }, [value]);

  const formatted = formatearPrecio(displayValue, moneda);
  const parts = formatted.split(/\s|(?=\d)|(?<=\D)(?=\d)|(?<=\d)(?=\D)/);
  
  return (
    <div className="flex items-baseline justify-center gap-2">
      <span className="text-vx-gold font-cormorant text-5xl md:text-6xl">$</span>
      <span className="text-vx-cream font-cormorant text-8xl md:text-9xl font-light tracking-tighter">
        {displayValue.toLocaleString()}
      </span>
      <span className="text-vx-tobacco font-mono text-sm md:text-base uppercase tracking-widest">{moneda}</span>
    </div>
  );
};

const TypewriterText = ({ text, delay = 6 }: { text: string, delay?: number }) => {
  const [displayedText, setDisplayedText] = useState('');
  
  useEffect(() => {
    let i = 0;
    const interval = setInterval(() => {
      setDisplayedText(text.slice(0, i + 1));
      i++;
      if (i >= text.length) clearInterval(interval);
    }, delay);
    return () => clearInterval(interval);
  }, [text, delay]);

  return <span>{displayedText}</span>;
};

export default function App() {
  const [state, setState] = useState<'INPUT' | 'CALCULATING' | 'VERDICT'>('INPUT');
  const [config, setConfig] = useState<Config>(() => leer('precio_config', {
    apiKey: '',
    moneda: 'USD',
    pais: 'Chile',
    costoHoraDefault: 0,
    industria: 'Tecnología'
  }));
  const [history, setHistory] = useState<HistoryItem[]>(() => leer('precio_historial', []));
  const [showConfig, setShowConfig] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [formData, setFormData] = useState<PricingData>({
    servicio: '',
    horas: 1,
    perfilCliente: 'PEQUEÑO',
    urgencia: false,
    costoHora: config.costoHoraDefault || 0
  });
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [loadingText, setLoadingText] = useState('EVALUANDO EL SERVICIO...');
  const [showMiniCalc, setShowMiniCalc] = useState(false);
  const [miniCalc, setMiniCalc] = useState({ gastos: 0, horas: 160 });
  const [copyStatus, setCopyStatus] = useState(false);

  const cursorRef = useRef<HTMLDivElement>(null);
  const [isHovering, setIsHovering] = useState(false);

  // Cursor logic
  useEffect(() => {
    const moveCursor = (e: MouseEvent) => {
      if (cursorRef.current) {
        cursorRef.current.style.left = `${e.clientX}px`;
        cursorRef.current.style.top = `${e.clientY}px`;
      }
    };
    window.addEventListener('mousemove', moveCursor);
    return () => window.removeEventListener('mousemove', moveCursor);
  }, []);

  useEffect(() => {
    const handleMouseOver = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'BUTTON' || target.tagName === 'A' || target.tagName === 'INPUT' || target.closest('button')) {
        setIsHovering(true);
      } else {
        setIsHovering(false);
      }
    };
    window.addEventListener('mouseover', handleMouseOver);
    return () => window.removeEventListener('mouseover', handleMouseOver);
  }, []);

  // Base calculation
  const precioBase = useMemo(() => {
    const costoOperativo = formData.horas * formData.costoHora;
    const margenBase = costoOperativo * 2.5;
    const ajusteCliente = formData.perfilCliente === 'PEQUEÑO' ? 1.0 : formData.perfilCliente === 'MEDIANO' ? 1.4 : 2.0;
    const ajusteUrgencia = formData.urgencia ? 1.3 : 1.0;
    return Math.round(margenBase * ajusteCliente * ajusteUrgencia);
  }, [formData]);

  const isFormComplete = formData.servicio && formData.horas > 0 && formData.costoHora > 0;

  const handleEmitirPrecio = async () => {
    setState('CALCULATING');
    
    // Rotating texts
    const texts = [
      "EVALUANDO EL SERVICIO...",
      "ANALIZANDO EL PERFIL DEL CLIENTE...",
      "CALCULANDO MARGEN OPERATIVO...",
      "VERIFICANDO PUNTO DE EQUILIBRIO...",
      "PREPARANDO EL VEREDICTO..."
    ];
    let i = 0;
    const interval = setInterval(() => {
      i = (i + 1) % texts.length;
      setLoadingText(texts[i]);
    }, 3000);

    const result = await calcularPrecio(formData);
    clearInterval(interval);
    setVerdict(result);
    setState('VERDICT');
  };

  const calcularPrecio = async (datos: PricingData): Promise<Verdict> => {
    if (!config.apiKey) {
      return modoDemo(datos);
    }

    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          max_tokens: 600,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: JSON.stringify({ ...datos, precioBase, moneda: config.moneda, industria: config.industria }) }
          ]
        })
      });

      const data = await res.json();
      if (data.error) throw new Error(data.error.message);
      return JSON.parse(data.choices[0].message.content);
    } catch (err) {
      console.warn('IA no disponible:', err);
      return modoDemo(datos);
    }
  };

  const modoDemo = (datos: PricingData): Verdict => {
    const costoOperativo = datos.horas * datos.costoHora;
    const precioRec = precioBase;
    const precioMin = Math.round(costoOperativo * 1.3);
    const anticipo = datos.perfilCliente === 'PEQUEÑO' ? Math.round(precioRec * 0.3) : Math.round(precioRec * 0.5);

    return {
      precio_recomendado: precioRec,
      precio_minimo: precioMin,
      anticipo_recomendado: anticipo,
      justificacion: `Basado en un margen de 2.5x sobre el costo operativo y ajustado por el perfil de cliente ${datos.perfilCliente}.`,
      advertencia: "En modo demo, los valores son estimaciones matemáticas puras sin análisis contextual de IA.",
      argumento_cliente: "Este presupuesto refleja la dedicación técnica y el compromiso de entrega inmediata para su proyecto."
    };
  };

  const handleSaveVerdict = () => {
    if (!verdict) return;
    const newItem: HistoryItem = {
      id: crypto.randomUUID(),
      servicio: formData.servicio,
      precioRecomendado: verdict.precio_recomendado,
      precioMinimo: verdict.precio_minimo,
      anticipo: verdict.anticipo_recomendado,
      perfilCliente: formData.perfilCliente,
      urgencia: formData.urgencia,
      veredictoCompleto: verdict,
      fecha: new Date().toISOString()
    };
    const newHistory = [newItem, ...history].slice(0, 10);
    setHistory(newHistory);
    guardar('precio_historial', newHistory);
    // Show confirmation
    setCopyStatus(true);
    setTimeout(() => setCopyStatus(false), 2000);
  };

  const handleCopyArgument = () => {
    if (!verdict) return;
    navigator.clipboard.writeText(verdict.argumento_cliente);
    setCopyStatus(true);
    setTimeout(() => setCopyStatus(false), 2000);
  };

  return (
    <div className="min-h-screen bg-vx-black selection:bg-vx-gold selection:text-vx-black overflow-x-hidden">
      <div className="grain" />
      <div ref={cursorRef} className={`custom-cursor ${isHovering ? 'hover' : ''}`} />

      {/* Header */}
      <header className="fixed top-0 left-0 w-full z-50 bg-vx-black/80 backdrop-blur-md border-b border-vx-border-gold px-6 py-4 flex justify-between items-center">
        <div className="flex flex-col">
          <div className="flex items-center gap-3">
            <span className="text-vx-gold text-lg">◆</span>
            <h1 className="font-cormorant font-semibold tracking-[0.4em] text-vx-cream text-lg">VORTEXIA</h1>
            <span className="text-vx-gold font-mono text-xs tracking-widest">PRECIO</span>
          </div>
          <p className="font-mono text-[10px] text-vx-tobacco mt-1">¿Cuánto cobrar por este trabajo?</p>
        </div>

        <div className="flex items-center gap-6">
          <div className="hidden md:flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full bg-vx-gold animate-pulse" />
            <span className="font-mono text-[10px] text-vx-tobacco uppercase tracking-widest">ACTIVO</span>
          </div>
          <button 
            onClick={() => setShowHistory(true)}
            className="font-mono text-[10px] text-vx-tobacco hover:text-vx-gold transition-colors uppercase tracking-widest"
          >
            HISTORIAL
          </button>
          <button 
            onClick={() => setShowConfig(true)}
            className="text-vx-tobacco hover:text-vx-gold transition-colors"
          >
            <Settings size={18} />
          </button>
        </div>
      </header>

      <main className="pt-32 pb-20 px-6 max-w-2xl mx-auto">
        <AnimatePresence mode="wait">
          {state === 'INPUT' && (
            <motion.div 
              key="input"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.8, ease: [0.4, 0, 0.2, 1] }}
              className="space-y-10"
            >
              <div className="space-y-2">
                <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-[0.2em]">¿QUÉ VAS A HACER?</label>
                <input 
                  autoFocus
                  type="text"
                  placeholder="Ej: Desarrollo de sistema web, consultoría financiera..."
                  className="w-full bg-transparent border-b border-vx-border-mid py-3 text-vx-cream focus:border-vx-gold outline-none transition-colors font-cormorant text-xl placeholder:text-vx-tobacco/50"
                  value={formData.servicio}
                  onChange={(e) => setFormData({ ...formData, servicio: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-[0.2em]">¿CUÁNTAS HORAS TE TOMARÁ?</label>
                <input 
                  type="number"
                  min="1"
                  step="0.5"
                  className="w-full bg-transparent border-b border-vx-border-mid py-3 text-vx-cream focus:border-vx-gold outline-none transition-colors font-mono text-lg"
                  value={formData.horas}
                  onChange={(e) => setFormData({ ...formData, horas: parseFloat(e.target.value) || 0 })}
                />
                <p className="font-mono text-[11px] text-vx-tobacco">
                  Tu costo operativo por este trabajo: {formatearPrecio(formData.horas * formData.costoHora, config.moneda)}
                </p>
              </div>

              <div className="space-y-4">
                <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-[0.2em]">¿QUÉ TAN GRANDE ES EL CLIENTE?</label>
                <div className="grid grid-cols-3 gap-3">
                  {(['PEQUEÑO', 'MEDIANO', 'GRANDE'] as ClientProfile[]).map((p) => (
                    <button
                      key={p}
                      onClick={() => setFormData({ ...formData, perfilCliente: p })}
                      className={`py-3 font-mono text-[10px] tracking-widest transition-all border ${
                        formData.perfilCliente === p 
                        ? 'bg-vx-gold-dim border-vx-gold text-vx-gold' 
                        : 'border-vx-border-mid text-vx-tobacco hover:border-vx-parchment'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-4">
                <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-[0.2em]">¿EL CLIENTE TIENE URGENCIA?</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => setFormData({ ...formData, urgencia: true })}
                    className={`py-3 font-mono text-[10px] tracking-widest transition-all border ${
                      formData.urgencia 
                      ? 'bg-vx-gold-dim border-vx-gold text-vx-gold' 
                      : 'border-vx-border-mid text-vx-tobacco hover:border-vx-parchment'
                    }`}
                  >
                    SÍ, LO NECESITA PRONTO
                  </button>
                  <button
                    onClick={() => setFormData({ ...formData, urgencia: false })}
                    className={`py-3 font-mono text-[10px] tracking-widest transition-all border ${
                      !formData.urgencia 
                      ? 'bg-vx-gold-dim border-vx-gold text-vx-gold' 
                      : 'border-vx-border-mid text-vx-tobacco hover:border-vx-parchment'
                    }`}
                  >
                    NO, HAY TIEMPO
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-end">
                  <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-[0.2em]">¿CUÁNTO TE CUESTA OPERAR POR HORA?</label>
                  <button 
                    onClick={() => setShowMiniCalc(!showMiniCalc)}
                    className="font-mono text-[10px] text-vx-tobacco hover:text-vx-gold uppercase tracking-widest flex items-center gap-1"
                  >
                    <Calculator size={12} /> NO SÉ
                  </button>
                </div>
                
                {showMiniCalc && (
                  <motion.div 
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    className="bg-vx-surface border border-vx-border p-4 space-y-4 mb-4"
                  >
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="font-mono text-[8px] text-vx-tobacco uppercase">Gastos fijos mensuales</label>
                        <input 
                          type="number"
                          className="w-full bg-vx-black border border-vx-border-mid p-2 text-vx-cream font-mono text-xs outline-none focus:border-vx-gold"
                          value={miniCalc.gastos}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value) || 0;
                            setMiniCalc({ ...miniCalc, gastos: val });
                            setFormData({ ...formData, costoHora: Math.round(val / miniCalc.horas) });
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-mono text-[8px] text-vx-tobacco uppercase">Horas trabajadas al mes</label>
                        <input 
                          type="number"
                          className="w-full bg-vx-black border border-vx-border-mid p-2 text-vx-cream font-mono text-xs outline-none focus:border-vx-gold"
                          value={miniCalc.horas}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value) || 1;
                            setMiniCalc({ ...miniCalc, horas: val });
                            setFormData({ ...formData, costoHora: Math.round(miniCalc.gastos / val) });
                          }}
                        />
                      </div>
                    </div>
                  </motion.div>
                )}

                <input 
                  type="number"
                  className="w-full bg-transparent border-b border-vx-border-mid py-3 text-vx-cream focus:border-vx-gold outline-none transition-colors font-mono text-lg"
                  value={formData.costoHora}
                  onChange={(e) => setFormData({ ...formData, costoHora: parseFloat(e.target.value) || 0 })}
                />
                <p className="font-mono text-[10px] text-vx-tobacco">
                  Divide tus gastos fijos mensuales por tus horas trabajadas. Ej: $500.000 / 160h = $3.125/h
                </p>
              </div>

              <div className="pt-10 space-y-6">
                <p className="font-mono text-[11px] text-vx-tobacco text-center">
                  Estimación preliminar: {formatearPrecio(precioBase, config.moneda)} — el veredicto final puede variar
                </p>
                
                {isFormComplete && (
                  <motion.button
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    onClick={handleEmitirPrecio}
                    className="w-full bg-vx-gold text-vx-black font-mono text-[11px] font-medium uppercase tracking-[0.2em] py-4 hover:brightness-110 hover:-translate-y-0.5 transition-all active:scale-95"
                  >
                    EMITIR PRECIO
                  </motion.button>
                )}
              </div>
            </motion.div>
          )}

          {state === 'CALCULATING' && (
            <motion.div 
              key="calculating"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-vx-black z-[60] flex flex-col items-center justify-center space-y-8"
            >
              <motion.span 
                animate={{ opacity: [0.4, 1, 0.4] }}
                transition={{ duration: 2, repeat: Infinity }}
                className="text-vx-gold text-7xl font-cormorant"
              >
                ◆
              </motion.span>
              <h2 className="font-cormorant italic text-3xl font-light text-vx-cream">Calculando el precio justo.</h2>
              <div className="w-48 h-[2px] bg-vx-border-mid relative overflow-hidden">
                <div className="loader-line absolute top-0 left-0" />
              </div>
              <p className="font-mono text-[10px] text-vx-tobacco uppercase tracking-widest">{loadingText}</p>
            </motion.div>
          )}

          {state === 'VERDICT' && verdict && (
            <motion.div 
              key="verdict"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="space-y-12 text-center"
            >
              <div className="space-y-2">
                <motion.div 
                  initial={{ width: 0 }}
                  animate={{ width: '100%' }}
                  transition={{ duration: 1, delay: 0.3 }}
                  className="h-[1px] bg-gradient-to-r from-transparent via-vx-gold to-transparent mx-auto"
                />
                <motion.p 
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.5 }}
                  className="font-mono text-[9px] text-vx-gold uppercase tracking-[0.4em] pt-4"
                >
                  VEREDICTO DE PRECIO
                </motion.p>
              </div>

              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.8 }}
                className="border-y border-vx-border-gold py-10 space-y-4"
              >
                <p className="font-mono text-[11px] text-vx-tobacco uppercase tracking-[0.3em]">COBRAR</p>
                <AnimatedCounter value={verdict.precio_recomendado} moneda={config.moneda} />
              </motion.div>

              <motion.p 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 1.1 }}
                className="font-cormorant italic text-xl text-vx-parchment max-w-lg mx-auto"
              >
                <TypewriterText text={verdict.justificacion} />
              </motion.p>

              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 1.4 }}
                className="grid grid-cols-1 md:grid-cols-2 gap-6"
              >
                <div className="bg-vx-surface border border-vx-border p-6 rounded-[2px] space-y-2 text-left">
                  <p className="font-mono text-[9px] text-vx-tobacco uppercase tracking-[0.25em]">PISO</p>
                  <div className="flex items-baseline gap-1">
                    <span className="text-vx-gold font-cormorant text-xl">$</span>
                    <span className="text-vx-amber font-cormorant text-4xl">{verdict.precio_minimo.toLocaleString()}</span>
                  </div>
                  <p className="font-baskerville italic text-[13px] text-vx-tobacco">Por debajo de esto, trabajas para nada.</p>
                </div>

                <div className="bg-vx-surface border border-vx-border p-6 rounded-[2px] space-y-2 text-left">
                  <p className="font-mono text-[9px] text-vx-tobacco uppercase tracking-[0.25em]">ANTICIPO</p>
                  <div className="flex items-baseline gap-1">
                    {verdict.anticipo_recomendado > 0 ? (
                      <>
                        <span className="text-vx-gold font-cormorant text-xl">$</span>
                        <span className="text-vx-cream font-cormorant text-4xl">{verdict.anticipo_recomendado.toLocaleString()}</span>
                      </>
                    ) : (
                      <span className="text-vx-tobacco font-cormorant text-2xl uppercase">NO APLICA</span>
                    )}
                  </div>
                  <p className="font-baskerville italic text-[13px] text-vx-tobacco">Monto a cobrar antes de empezar.</p>
                </div>
              </motion.div>

              {verdict.advertencia && (
                <motion.div 
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 1.7 }}
                  className="border-left-2 border-vx-amber bg-vx-amber-dim/20 p-6 text-left"
                >
                  <p className="font-mono text-[9px] text-vx-amber uppercase tracking-[0.3em] mb-2">ATENCIÓN</p>
                  <p className="font-baskerville italic text-[15px] text-vx-parchment">{verdict.advertencia}</p>
                </motion.div>
              )}

              <motion.div 
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 2.0 }}
                className="border-l-2 border-vx-gold bg-vx-gold-dim/10 p-6 text-left relative group"
              >
                <p className="font-mono text-[9px] text-vx-gold uppercase tracking-[0.3em] mb-2">SI EL CLIENTE PREGUNTA EL PRECIO</p>
                <p className="font-cormorant italic text-lg text-vx-cream pr-10">
                  <TypewriterText text={verdict.argumento_cliente} />
                </p>
                <button 
                  onClick={handleCopyArgument}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-vx-tobacco hover:text-vx-gold transition-colors"
                >
                  {copyStatus ? <Check size={16} className="text-vx-forest" /> : <Copy size={16} />}
                </button>
              </motion.div>

              <motion.div 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 2.3 }}
                className="flex flex-col md:flex-row gap-4 pt-6"
              >
                <button 
                  onClick={handleSaveVerdict}
                  className="flex-1 border border-vx-gold text-vx-gold font-mono text-[11px] uppercase tracking-[0.2em] py-4 hover:bg-vx-gold-dim transition-all"
                >
                  {copyStatus ? 'GUARDADO' : 'GUARDAR'}
                </button>
                <button 
                  onClick={() => {
                    setState('INPUT');
                    setVerdict(null);
                  }}
                  className="flex-1 text-vx-tobacco font-mono text-[11px] uppercase tracking-[0.2em] py-4 hover:text-vx-cream transition-all"
                >
                  NUEVA CONSULTA
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Modals */}
      <AnimatePresence>
        {showConfig && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-6"
          >
            <div className="absolute inset-0 bg-vx-black/90 backdrop-blur-xl" onClick={() => setShowConfig(false)} />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-vx-raised border border-vx-border p-8 w-full max-w-md relative z-10 space-y-8"
            >
              <div className="flex justify-between items-center">
                <h2 className="font-cormorant text-2xl text-vx-gold tracking-widest">CONFIGURACIÓN</h2>
                <button onClick={() => setShowConfig(false)} className="text-vx-tobacco hover:text-vx-cream"><X size={20} /></button>
              </div>

              <div className="space-y-6">
                <div className="space-y-2">
                  <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-widest">OpenAI API Key</label>
                  <input 
                    type="password"
                    placeholder="sk-..."
                    className="w-full bg-vx-black border border-vx-border-mid p-3 text-vx-cream font-mono text-xs outline-none focus:border-vx-gold"
                    value={config.apiKey}
                    onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-widest">Moneda</label>
                    <select 
                      className="w-full bg-vx-black border border-vx-border-mid p-3 text-vx-cream font-mono text-xs outline-none focus:border-vx-gold appearance-none"
                      value={config.moneda}
                      onChange={(e) => setConfig({ ...config, moneda: e.target.value })}
                    >
                      {['USD', 'CLP', 'MXN', 'EUR', 'COP', 'ARS'].map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-widest">País</label>
                    <select 
                      className="w-full bg-vx-black border border-vx-border-mid p-3 text-vx-cream font-mono text-xs outline-none focus:border-vx-gold appearance-none"
                      value={config.pais}
                      onChange={(e) => setConfig({ ...config, pais: e.target.value })}
                    >
                      {['Chile', 'México', 'Colombia', 'Argentina', 'España', 'Otro'].map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-widest">Costo por hora default</label>
                  <input 
                    type="number"
                    className="w-full bg-vx-black border border-vx-border-mid p-3 text-vx-cream font-mono text-xs outline-none focus:border-vx-gold"
                    value={config.costoHoraDefault}
                    onChange={(e) => setConfig({ ...config, costoHoraDefault: parseFloat(e.target.value) || 0 })}
                  />
                </div>

                <div className="space-y-2">
                  <label className="font-mono text-[9px] text-vx-tobacco uppercase tracking-widest">Industria</label>
                  <select 
                    className="w-full bg-vx-black border border-vx-border-mid p-3 text-vx-cream font-mono text-xs outline-none focus:border-vx-gold appearance-none"
                    value={config.industria}
                    onChange={(e) => setConfig({ ...config, industria: e.target.value })}
                  >
                    {['Tecnología', 'Consultoría', 'Diseño', 'Legal', 'Construcción', 'Marketing', 'Manufactura', 'Salud', 'Educación', 'Otro'].map(i => <option key={i} value={i}>{i}</option>)}
                  </select>
                </div>
              </div>

              <button 
                onClick={() => {
                  guardar('precio_config', config);
                  setShowConfig(false);
                }}
                className="w-full bg-vx-gold text-vx-black font-mono text-[11px] font-medium uppercase tracking-[0.2em] py-4 hover:brightness-110 transition-all"
              >
                GUARDAR CAMBIOS
              </button>
            </motion.div>
          </motion.div>
        )}

        {showHistory && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-6"
          >
            <div className="absolute inset-0 bg-vx-black/90 backdrop-blur-xl" onClick={() => setShowHistory(false)} />
            <motion.div 
              initial={{ x: 100, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              className="bg-vx-raised border border-vx-border p-8 w-full max-w-md h-[80vh] relative z-10 flex flex-col"
            >
              <div className="flex justify-between items-center mb-8">
                <h2 className="font-cormorant text-2xl text-vx-gold tracking-widest">HISTORIAL</h2>
                <button onClick={() => setShowHistory(false)} className="text-vx-tobacco hover:text-vx-cream"><X size={20} /></button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-4 pr-2">
                {history.length === 0 ? (
                  <p className="font-mono text-[10px] text-vx-tobacco text-center pt-20 uppercase tracking-widest">Sin veredictos previos.</p>
                ) : (
                  history.map((item) => (
                    <button 
                      key={item.id}
                      onClick={() => {
                        setVerdict(item.veredictoCompleto);
                        setFormData({
                          servicio: item.servicio,
                          horas: 0, // Not stored in history root but could be
                          perfilCliente: item.perfilCliente,
                          urgencia: item.urgencia,
                          costoHora: 0
                        });
                        setState('VERDICT');
                        setShowHistory(false);
                      }}
                      className="w-full bg-vx-surface border border-vx-border p-4 text-left hover:border-vx-gold transition-all group"
                    >
                      <div className="flex justify-between items-start mb-2">
                        <h3 className="font-mono text-xs text-vx-cream group-hover:text-vx-gold transition-colors">{item.servicio}</h3>
                        <span className="font-mono text-[8px] text-vx-tobacco">{new Date(item.fecha).toLocaleDateString()}</span>
                      </div>
                      <div className="flex justify-between items-end">
                        <p className="font-cormorant text-xl text-vx-gold">{formatearPrecio(item.precioRecomendado, config.moneda)}</p>
                        <span className="font-mono text-[8px] text-vx-tobacco border border-vx-border-mid px-1.5 py-0.5 uppercase tracking-widest">{item.perfilCliente}</span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {!config.apiKey && state === 'INPUT' && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40">
          <p className="font-mono text-[10px] text-vx-tobacco uppercase tracking-widest bg-vx-raised/80 backdrop-blur px-4 py-2 border border-vx-border-mid">
            Modo demostración activo. Configura API Key en <Settings size={10} className="inline" /> para activar el sistema.
          </p>
        </div>
      )}
    </div>
  );
}
