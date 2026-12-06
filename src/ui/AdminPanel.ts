export interface AdminCallbacks {
  onFeedOne: () => void;
  onSetDanger: () => void;
  onTriggerOvereat: () => void;
  onTriggerTea: () => void;
  onTriggerWasabi: () => void;
  onTriggerSoy: () => void;
  onTriggerGinger: () => void;
  onTriggerChopsticks: () => void;
  onTriggerCombo3: () => void;
  onTriggerWin: () => void;
  onToggleFastBelt: () => boolean;
}

export class AdminPanel {
  private root: HTMLDivElement;
  private bodyEl: HTMLDivElement;
  private collapsed = false;

  constructor(callbacks: AdminCallbacks) {
    const existing = document.getElementById('kz-admin');
    if (existing) existing.remove();

    this.root = document.createElement('div');
    this.root.id = 'kz-admin';
    this.root.className = 'kz-admin';

    const header = document.createElement('button');
    header.className = 'kz-admin-toggle';
    header.textContent = 'Админ-панель ▾';
    header.onclick = () => {
      this.collapsed = !this.collapsed;
      this.bodyEl.style.display = this.collapsed ? 'none' : 'flex';
      header.textContent = this.collapsed ? 'Админ-панель ▸' : 'Админ-панель ▾';
    };

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'kz-admin-body';

    const addSection = (title: string) => {
      const lbl = document.createElement('div');
      lbl.className = 'kz-admin-sec';
      lbl.textContent = title;
      this.bodyEl.appendChild(lbl);
    };

    const addBtn = (label: string, onClick: (btn: HTMLButtonElement) => void) => {
      const btn = document.createElement('button');
      btn.className = 'kz-admin-btn';
      btn.textContent = label;
      btn.onclick = () => onClick(btn);
      this.bodyEl.appendChild(btn);
    };

    addSection('Кот-Сумоист');
    addBtn('Скормить 1 суши', () => callbacks.onFeedOne());
    addBtn('Стадия опасности (4/5)', () => callbacks.onSetDanger());
    addBtn('Переедание (Game Over)', () => callbacks.onTriggerOvereat());
    addBtn('Зелёный чай (2-й шанс)', () => callbacks.onTriggerTea());

    addSection('Бонусы и комбо');
    addBtn('Васаби-бомба', () => callbacks.onTriggerWasabi());
    addBtn('Соевый соус (6с)', () => callbacks.onTriggerSoy());
    addBtn('Имбирь откат (3с)', () => callbacks.onTriggerGinger());
    addBtn('Золотые палочки (8с)', () => callbacks.onTriggerChopsticks());
    addBtn('Комбо x3 (колокольчик)', () => callbacks.onTriggerCombo3());

    addSection('Лента и уровень');
    addBtn('Ускорить ленту: x1', (btn) => {
      const fast = callbacks.onToggleFastBelt();
      btn.textContent = fast ? 'Ускорить ленту: x3' : 'Ускорить ленту: x1';
    });
    addBtn('Победа (Win)', () => callbacks.onTriggerWin());

    this.root.append(header, this.bodyEl);
    document.body.appendChild(this.root);
  }

  public destroy(): void {
    this.root.remove();
  }
}
