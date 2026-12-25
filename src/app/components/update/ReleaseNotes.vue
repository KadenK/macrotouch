<script lang="ts">
import { defineComponent, h, type VNodeChild } from 'vue'

/** Code, bold text, a link, or a bare address. */
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s)]+)/g

/**
 * The notes of a release: the headings, lists and inline marks that our changelog uses, out of all of Markdown. They
 * become elements rather than HTML, so nothing in the text can be more than text.
 */
export default defineComponent({
  props: {
    text: { type: String, required: true },
    /** What the links in it are relative to. */
    base: { type: String, required: true },
  },
  setup(props) {
    function link(address: string, content: VNodeChild[]) {
      const url = URL.parse(address, props.base)
      if (!url || !/^https?:$/.test(url.protocol)) return h('span', content)
      return h('a', { href: url.href, target: '_blank', rel: 'noreferrer' }, content)
    }

    function inline(text: string): VNodeChild[] {
      const parts: VNodeChild[] = []
      let end = 0
      for (const match of text.matchAll(INLINE)) {
        const [all, code, bold, label, address, bare] = match
        parts.push(text.slice(end, match.index))
        if (code) parts.push(h('code', code))
        else if (bold) parts.push(h('strong', inline(bold)))
        else if (label && address) parts.push(link(address, inline(label)))
        else if (bare) parts.push(link(bare, [bare]))
        end = match.index + all.length
      }
      return [...parts, text.slice(end)]
    }

    function blocks(text: string): VNodeChild[] {
      const result: VNodeChild[] = []
      let items: string[] = []
      let paragraph: string[] = []
      const finish = () => {
        if (items.length)
          result.push(
            h(
              'ul',
              items.map((item) => h('li', inline(item))),
            ),
          )
        if (paragraph.length) result.push(h('p', inline(paragraph.join(' '))))
        items = []
        paragraph = []
      }
      for (const line of text.split(/\r?\n/)) {
        const heading = /^#+\s+(.*)/.exec(line)?.[1]
        const item = /^\s*[-*]\s+(.*)/.exec(line)?.[1]
        if (heading) {
          finish()
          result.push(h('h4', inline(heading)))
        } else if (item) {
          if (paragraph.length) finish()
          items.push(item)
        } else if (!line.trim()) finish()
        // The rest of an item that goes on over several lines.
        else if (items.length) items.push(`${items.pop()} ${line.trim()}`)
        else paragraph.push(line.trim())
      }
      finish()
      return result
    }

    return () => h('div', { class: 'release-notes' }, blocks(props.text))
  },
})
</script>

<style>
.release-notes {
  font-size: var(--text-sm);
  overflow-wrap: anywhere;

  h4 {
    margin: var(--space-4) 0 var(--space-2);
    font-size: var(--text-sm);
  }

  > :first-child {
    margin-top: 0;
  }

  ul {
    margin: 0;
    padding-left: var(--space-5);
    color: var(--color-ink-2);
  }

  li {
    margin-bottom: var(--space-1);
  }

  p {
    margin-bottom: var(--space-2);
  }

  code {
    padding: 0 0.25em;
    border-radius: 4px;
    background: var(--color-hover);
    font-family: var(--font-mono);
    font-size: 0.92em;
  }
}
</style>
